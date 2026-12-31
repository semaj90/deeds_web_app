/** Colour grade + optional layer mask for RGBA8 frames, as a WGSL compute pass on Dawn. */
import { create, globals } from 'webgpu';

Object.assign(globalThis, globals);

export const GRADE_WGSL = /* wgsl */ `
struct GradeParams {
  grade : vec4<f32>,      // x saturation, y brightness, z contrast, w unused
  size : vec2<u32>,
  layer_mask : u32,       // bit n keeps layer n
  has_layers : u32,
};
@group(0) @binding(0) var<uniform> params : GradeParams;
@group(0) @binding(1) var<storage, read> src : array<u32>;
@group(0) @binding(2) var<storage, read_write> dst : array<u32>;
@group(0) @binding(3) var layer_ids : texture_2d<u32>;

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id : vec3<u32>) {
  if (id.x >= params.size.x || id.y >= params.size.y) { return; }
  let out_index = id.y * params.size.x + id.x;
  // One sample position for both the colour and its layer ID.
  let at = id.xy;
  if (params.has_layers == 1u) {
    let layer = textureLoad(layer_ids, at, 0).r;
    if (layer >= 32u || (params.layer_mask & (1u << layer)) == 0u) {
      dst[out_index] = 0xff000000u; // opaque black
      return;
    }
  }
  let color = unpack4x8unorm(src[at.y * params.size.x + at.x]);
  let luma = dot(color.rgb, vec3<f32>(0.2126, 0.7152, 0.0722));
  var rgb = mix(vec3<f32>(luma), color.rgb, params.grade.x);
  rgb = (rgb - vec3<f32>(0.5)) * params.grade.z + vec3<f32>(0.5) + vec3<f32>(params.grade.y);
  dst[out_index] = pack4x8unorm(vec4<f32>(clamp(rgb, vec3<f32>(0.0), vec3<f32>(1.0)), color.a));
}
`;

export async function createGrader({ width, height, saturation = 1, brightness = 0, contrast = 1, layerMask = 0xffffffff }) {
	for (const n of [width, height]) if (!Number.isInteger(n) || n < 1 || n > 4096) throw new Error('GRADE_BAD_SIZE');
	for (const n of [saturation, brightness, contrast]) if (!Number.isFinite(n)) throw new Error('GRADE_BAD_VALUE');

	let gpu = create([]);
	const adapter = await gpu.requestAdapter({ powerPreference: 'high-performance' });
	if (!adapter || adapter.info?.isFallbackAdapter) throw new Error('GRADE_NO_GPU_ADAPTER');
	const device = await adapter.requestDevice();
	const bytes = width * height * 4;

	const uniform = device.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
	const src = device.createBuffer({ size: bytes, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
	const dst = device.createBuffer({ size: bytes, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
	const readback = device.createBuffer({ size: bytes, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
	const layers = device.createTexture({ size: [width, height], format: 'r8uint', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });

	device.pushErrorScope('validation');
	const pipeline = device.createComputePipeline({
		layout: 'auto',
		compute: { module: device.createShaderModule({ code: GRADE_WGSL }), entryPoint: 'main' }
	});
	const bindGroup = device.createBindGroup({
		layout: pipeline.getBindGroupLayout(0),
		entries: [
			{ binding: 0, resource: { buffer: uniform } },
			{ binding: 1, resource: { buffer: src } },
			{ binding: 2, resource: { buffer: dst } },
			{ binding: 3, resource: layers.createView() }
		]
	});
	const setupError = await device.popErrorScope();
	if (setupError) throw new Error(`GRADE_SHADER_INVALID: ${setupError.message}`);

	const params = new ArrayBuffer(32);
	new Float32Array(params, 0, 4).set([saturation, brightness, contrast, 0]);
	new Uint32Array(params, 16, 4).set([width, height, layerMask >>> 0, 0]);

	return {
		adapter: adapter.info,
		/** @param {Uint8Array} rgba one frame @param {Uint8Array} [layerIds] one byte per pixel */
		async grade(rgba, layerIds) {
			if (rgba.byteLength !== bytes) throw new Error('GRADE_BAD_FRAME');
			if (layerIds && layerIds.byteLength !== width * height) throw new Error('GRADE_BAD_LAYERS');
			new Uint32Array(params, 28, 1)[0] = layerIds ? 1 : 0;
			device.pushErrorScope('validation');
			device.queue.writeBuffer(uniform, 0, params);
			device.queue.writeBuffer(src, 0, rgba);
			if (layerIds) device.queue.writeTexture({ texture: layers }, layerIds, { bytesPerRow: width }, [width, height]);
			const encoder = device.createCommandEncoder();
			const pass = encoder.beginComputePass();
			pass.setPipeline(pipeline);
			pass.setBindGroup(0, bindGroup);
			pass.dispatchWorkgroups(Math.ceil(width / 8), Math.ceil(height / 8));
			pass.end();
			encoder.copyBufferToBuffer(dst, 0, readback, 0, bytes);
			device.queue.submit([encoder.finish()]);
			const failure = await device.popErrorScope();
			if (failure) throw new Error(`GRADE_GPU_ERROR: ${failure.message}`);
			await readback.mapAsync(GPUMapMode.READ);
			const result = Buffer.from(readback.getMappedRange().slice(0));
			readback.unmap();
			return result;
		},
		destroy() {
			device.destroy();
			gpu = null; // Dawn keeps the process alive while this is referenced
		}
	};
}
