// Compares the CPU raster reference with the browser's WebGPU rasterizer on the same triangles.
// Raw WebGPU, not Three.js/TSL. The adapter that ran is attached to the report; no adapter means skip.
import { expect, test } from '@playwright/test';
import { rasterizeReferenceV1, type RasterTriangleV1 } from '../../src/lib/reconstruction/scene-raster-reference-v1.js';

test.use({ launchOptions: { args: ['--enable-unsafe-webgpu'] }, channel: 'chromium' });

test('WebGPU triangle coverage matches the CPU reference pixel for pixel', async ({ page }, info) => {
	const size = 64;
	let seed = 20270101;
	const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
	// Overlapping random triangles plus a pair that share an edge. Distinct depths avoid depth ties.
	const triangles: RasterTriangleV1[] = Array.from({ length: 24 }, (_, i) => {
		const z = (i + 1) / 40;
		return [0, 1, 2].map(() => [random() * size, random() * size, z] as const) as unknown as RasterTriangleV1;
	});
	triangles.push([[4, 4, 0.9], [60, 4, 0.9], [60, 60, 0.9]], [[4, 4, 0.9], [60, 60, 0.9], [4, 60, 0.9]]);

	await page.goto('/demos/detective-sim', { waitUntil: 'domcontentloaded' });
	const gpu = await page.evaluate(async ({ size, triangles }) => {
		const adapter = await (navigator as any).gpu?.requestAdapter();
		if (!adapter) return null;
		const device = await adapter.requestDevice();
		const G = globalThis as any;
		// x, y, z, triangle id per vertex, converted from pixel to clip space.
		const data = new Float32Array(triangles.flatMap((t, id) =>
			t.flatMap(([x, y, z]) => [(x / size) * 2 - 1, 1 - (y / size) * 2, z, id])));
		const vertices = device.createBuffer({ size: data.byteLength, usage: G.GPUBufferUsage.VERTEX | G.GPUBufferUsage.COPY_DST });
		device.queue.writeBuffer(vertices, 0, data);
		const module = device.createShaderModule({ code: `
			struct Out { @builtin(position) p: vec4f, @location(0) @interpolate(flat) id: u32 };
			@vertex fn vs(@location(0) v: vec4f) -> Out { return Out(vec4f(v.xyz, 1.0), u32(v.w)); }
			@fragment fn fs(i: Out) -> @location(0) u32 { return i.id + 1u; }` });
		const pipeline = device.createRenderPipeline({
			layout: 'auto',
			vertex: { module, entryPoint: 'vs', buffers: [{ arrayStride: 16, attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x4' }] }] },
			fragment: { module, entryPoint: 'fs', targets: [{ format: 'r32uint' }] },
			primitive: { topology: 'triangle-list', cullMode: 'none' },
			depthStencil: { format: 'depth32float', depthWriteEnabled: true, depthCompare: 'less' }
		});
		const usage = G.GPUTextureUsage;
		const color = device.createTexture({ size: [size, size], format: 'r32uint', usage: usage.RENDER_ATTACHMENT | usage.COPY_SRC });
		const depth = device.createTexture({ size: [size, size], format: 'depth32float', usage: usage.RENDER_ATTACHMENT });
		const rowBytes = Math.ceil((size * 4) / 256) * 256;
		const read = device.createBuffer({ size: rowBytes * size, usage: G.GPUBufferUsage.COPY_DST | G.GPUBufferUsage.MAP_READ });
		const encoder = device.createCommandEncoder();
		const pass = encoder.beginRenderPass({
			colorAttachments: [{ view: color.createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] }],
			depthStencilAttachment: { view: depth.createView(), depthLoadOp: 'clear', depthStoreOp: 'store', depthClearValue: 1 }
		});
		pass.setPipeline(pipeline);
		pass.setVertexBuffer(0, vertices);
		pass.draw(triangles.length * 3);
		pass.end();
		encoder.copyTextureToBuffer({ texture: color }, { buffer: read, bytesPerRow: rowBytes }, [size, size]);
		device.queue.submit([encoder.finish()]);
		await read.mapAsync(G.GPUMapMode.READ);
		const words = new Uint32Array(read.getMappedRange());
		const ids: number[] = [];
		for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) ids.push(words[(y * rowBytes) / 4 + x]! - 1);
		const { vendor, architecture, description } = adapter.info ?? {};
		return { ids, adapter: { vendor, architecture, description, isFallbackAdapter: adapter.info?.isFallbackAdapter } };
	}, { size, triangles });

	test.skip(!gpu, 'No WebGPU adapter in this browser');
	const cpu = rasterizeReferenceV1(size, size, triangles);
	const mismatches = gpu!.ids.filter((id, i) => id !== cpu.ids[i]).length;
	const report = { size, triangles: triangles.length, coveredPixels: cpu.ids.filter((v) => v >= 0).length, mismatches, adapter: gpu!.adapter };
	console.log(JSON.stringify(report));
	await info.attach('raster-parity', { body: JSON.stringify(report, null, 2), contentType: 'application/json' });
	expect(mismatches).toBe(0);
});
