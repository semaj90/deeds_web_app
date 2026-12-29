import taauWgslSource from './taau-resolve-v1.wgsl?raw';
import {
	DEFAULT_TAAU_PARAMS_V1,
	TAAU_UNIFORM_BYTES_V1,
	haltonJitter2DV1,
	packTaauUniformsV1,
} from './taau-resolve-v1.js';

export interface TaauWebGpuRunResultV1 {
	status: 'PASS' | 'FAIL' | 'NO_WEBGPU';
	backend: string;
	adapterName: string;
	renderWidth: number;
	renderHeight: number;
	displayWidth: number;
	displayHeight: number;
	framesRun: number;
	elapsedMs: number;
	meanLumaDiff: number;
	maxChannelDiff: number;
	nonZeroPixels: number;
	totalDisplayPixels: number;
	currRgba: Uint8ClampedArray | null;
	resolvedRgba: Uint8ClampedArray | null;
	error: string | null;
}

const align256 = (bytes: number): number => Math.ceil(bytes / 256) * 256;

/** Minimal IEEE-754 float16 -> float32 decoder (browser-portable, zero deps). */
function f16ToF32(h: number): number {
	const s = (h & 0x8000) >> 15;
	const e = (h & 0x7c00) >> 10;
	const f = h & 0x03ff;
	if (e === 0) return (s ? -1 : 1) * Math.pow(2, -14) * (f / 1024);
	if (e === 0x1f) return f ? NaN : (s ? -1 : 1) * Infinity;
	return (s ? -1 : 1) * Math.pow(2, e - 15) * (1 + f / 1024);
}

/** Deterministic diagonal edge + checkerboard synthetic scene (in [0, 1]). */
function buildSyntheticFrame(
	renderW: number,
	renderH: number,
	jitterX: number,
	jitterY: number,
	frameIdx: number
): {
	color: Float32Array;
	depth: Float32Array;
	motion: Float32Array;
	reactive: Uint8Array;
} {
	const color = new Float32Array(renderW * renderH * 4);
	const depth = new Float32Array(renderW * renderH);
	const motion = new Float32Array(renderW * renderH * 2);
	const reactive = new Uint8Array(renderW * renderH);

	const shift = frameIdx * 0.0; // static camera so temporal accumulation converges
	for (let y = 0; y < renderH; y += 1) {
		for (let x = 0; x < renderW; x += 1) {
			const i = y * renderW + x;
			const fx = (x + 0.5 + jitterX) / renderW + shift;
			const fy = (y + 0.5 + jitterY) / renderH;

			const inDiag = fx + fy > 0.85 && fx + fy < 1.25;
			const checker = ((Math.floor(fx * 16) + Math.floor(fy * 16)) & 1) === 0;
			let r = 0.08 + 0.25 * fx;
			let g = 0.14 + 0.35 * fy;
			let b = 0.28 + 0.2 * (1 - fx);
			let d = 0.2;

			if (inDiag) {
				r = checker ? 0.92 : 0.22;
				g = checker ? 0.68 : 0.45;
				b = checker ? 0.25 : 0.88;
				d = 0.85; // closer foreground in reversed-Z
			}

			color[i * 4 + 0] = r;
			color[i * 4 + 1] = g;
			color[i * 4 + 2] = b;
			color[i * 4 + 3] = 1.0;
			depth[i] = d;
			motion[i * 2 + 0] = 0.0;
			motion[i * 2 + 1] = 0.0;
			reactive[i] = inDiag && fx > 0.55 && fy > 0.55 ? 128 : 0;
		}
	}
	return { color, depth, motion, reactive };
}

function toRgba8FromF32(src: Float32Array, w: number, h: number): Uint8ClampedArray {
	const out = new Uint8ClampedArray(w * h * 4);
	for (let i = 0; i < w * h; i += 1) {
		out[i * 4 + 0] = Math.round(Math.max(0, Math.min(1, src[i * 4 + 0])) * 255);
		out[i * 4 + 1] = Math.round(Math.max(0, Math.min(1, src[i * 4 + 1])) * 255);
		out[i * 4 + 2] = Math.round(Math.max(0, Math.min(1, src[i * 4 + 2])) * 255);
		out[i * 4 + 3] = 255;
	}
	return out;
}

/**
 * Compiles and dispatches `taau-resolve-v1.wgsl` on a real WebGPU device
 * across `frames` Halton-jittered frames (`renderW×renderH` → `displayW×displayH`),
 * then reads back the resolved `rgba16float` history buffer.
 */
export async function runTaauWebGpuCanaryV1(opts?: {
	renderWidth?: number;
	renderHeight?: number;
	displayWidth?: number;
	displayHeight?: number;
	frames?: number;
}): Promise<TaauWebGpuRunResultV1> {
	const renderWidth = opts?.renderWidth ?? 64;
	const renderHeight = opts?.renderHeight ?? 64;
	const displayWidth = opts?.displayWidth ?? 128;
	const displayHeight = opts?.displayHeight ?? 128;
	const frames = opts?.frames ?? 8;
	const totalDisplayPixels = displayWidth * displayHeight;

	if (typeof navigator === 'undefined' || !('gpu' in navigator) || !navigator.gpu) {
		return {
			status: 'NO_WEBGPU',
			backend: 'none',
			adapterName: 'unavailable',
			renderWidth,
			renderHeight,
			displayWidth,
			displayHeight,
			framesRun: 0,
			elapsedMs: 0,
			meanLumaDiff: 0,
			maxChannelDiff: 0,
			nonZeroPixels: 0,
			totalDisplayPixels,
			currRgba: null,
			resolvedRgba: null,
			error: 'WebGPU (navigator.gpu) is not available in this browser.',
		};
	}

	const t0 = performance.now();
	let device: GPUDevice | null = null;
	try {
		const adapter = await navigator.gpu.requestAdapter();
		if (!adapter) {
			return {
				status: 'NO_WEBGPU',
				backend: 'none',
				adapterName: 'no-adapter',
				renderWidth,
				renderHeight,
				displayWidth,
				displayHeight,
				framesRun: 0,
				elapsedMs: 0,
				meanLumaDiff: 0,
				maxChannelDiff: 0,
				nonZeroPixels: 0,
				totalDisplayPixels,
				currRgba: null,
				resolvedRgba: null,
				error: 'WebGPU adapter request returned null.',
			};
		}
		const adapterInfo = (adapter as unknown as { info?: { description?: string; device?: string } }).info;
		const adapterName = adapterInfo?.description || adapterInfo?.device || 'webgpu-adapter';

		device = await adapter.requestDevice();

		const shaderModule = device.createShaderModule({
			label: 'taau-resolve-v1',
			code: taauWgslSource,
		});
		const info = await shaderModule.getCompilationInfo();
		const wgslErrors = info.messages.filter((m) => m.type === 'error');
		if (wgslErrors.length > 0) {
			throw new Error(`WGSL compile error: ${wgslErrors.map((e) => `${e.lineNum}: ${e.message}`).join('; ')}`);
		}

		const pipeline = device.createComputePipeline({
			label: 'taau-resolve-pipeline-v1',
			layout: 'auto',
			compute: { module: shaderModule, entryPoint: 'main' },
		});

		const uniformBuffer = device.createBuffer({
			size: TAAU_UNIFORM_BYTES_V1,
			usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
		});

		const colorTex = device.createTexture({
			size: [renderWidth, renderHeight],
			format: 'rgba32float',
			usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
		});
		const depthTex = device.createTexture({
			size: [renderWidth, renderHeight],
			format: 'r32float',
			usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
		});
		const motionTex = device.createTexture({
			size: [renderWidth, renderHeight],
			format: 'rg32float',
			usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
		});
		const reactiveTex = device.createTexture({
			size: [renderWidth, renderHeight],
			format: 'r8unorm',
			usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
		});

		const historyA = device.createTexture({
			size: [displayWidth, displayHeight],
			format: 'rgba16float',
			usage:
				GPUTextureUsage.TEXTURE_BINDING |
				GPUTextureUsage.STORAGE_BINDING |
				GPUTextureUsage.COPY_SRC |
				GPUTextureUsage.COPY_DST,
		});
		const historyB = device.createTexture({
			size: [displayWidth, displayHeight],
			format: 'rgba16float',
			usage:
				GPUTextureUsage.TEXTURE_BINDING |
				GPUTextureUsage.STORAGE_BINDING |
				GPUTextureUsage.COPY_SRC |
				GPUTextureUsage.COPY_DST,
		});

		const linearSampler = device.createSampler({
			magFilter: 'linear',
			minFilter: 'linear',
			addressModeU: 'clamp-to-edge',
			addressModeV: 'clamp-to-edge',
		});

		let prev = historyA;
		let curr = historyB;
		let lastCurrF32: Float32Array<ArrayBufferLike> = new Float32Array(renderWidth * renderHeight * 4);

		for (let f = 0; f < frames; f += 1) {
			const { jitterX, jitterY } = haltonJitter2DV1(f);
			const scene = buildSyntheticFrame(renderWidth, renderHeight, jitterX, jitterY, f);
			lastCurrF32 = scene.color;

			const uniforms = packTaauUniformsV1({
				renderWidth,
				renderHeight,
				displayWidth,
				displayHeight,
				jitterX,
				jitterY,
				...DEFAULT_TAAU_PARAMS_V1,
				baseAlpha: f === 0 ? 1.0 : DEFAULT_TAAU_PARAMS_V1.baseAlpha,
			});
			device.queue.writeBuffer(uniformBuffer, 0, uniforms);

			device.queue.writeTexture(
				{ texture: colorTex },
				scene.color,
				{ bytesPerRow: renderWidth * 16 },
				[renderWidth, renderHeight]
			);
			device.queue.writeTexture(
				{ texture: depthTex },
				scene.depth,
				{ bytesPerRow: renderWidth * 4 },
				[renderWidth, renderHeight]
			);
			device.queue.writeTexture(
				{ texture: motionTex },
				scene.motion,
				{ bytesPerRow: renderWidth * 8 },
				[renderWidth, renderHeight]
			);
			device.queue.writeTexture(
				{ texture: reactiveTex },
				scene.reactive,
				{ bytesPerRow: renderWidth },
				[renderWidth, renderHeight]
			);

			const bindGroup = device.createBindGroup({
				layout: pipeline.getBindGroupLayout(0),
				entries: [
					{ binding: 0, resource: { buffer: uniformBuffer } },
					{ binding: 1, resource: colorTex.createView() },
					{ binding: 2, resource: depthTex.createView() },
					{ binding: 3, resource: motionTex.createView() },
					{ binding: 4, resource: reactiveTex.createView() },
					{ binding: 5, resource: prev.createView() },
					{ binding: 6, resource: linearSampler },
					{ binding: 7, resource: curr.createView() },
				],
			});

			const encoder = device.createCommandEncoder();
			const pass = encoder.beginComputePass();
			pass.setPipeline(pipeline);
			pass.setBindGroup(0, bindGroup);
			pass.dispatchWorkgroups(Math.ceil(displayWidth / 8), Math.ceil(displayHeight / 8));
			pass.end();
			device.queue.submit([encoder.finish()]);

			const tmp = prev;
			prev = curr;
			curr = tmp;
		}

		// Read back final resolved texture (`prev` holds latest written output)
		const bytesPerRow = align256(displayWidth * 8); // rgba16float = 8 B/px
		const readBuffer = device.createBuffer({
			size: bytesPerRow * displayHeight,
			usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
		});
		const copyEnc = device.createCommandEncoder();
		copyEnc.copyTextureToBuffer(
			{ texture: prev },
			{ buffer: readBuffer, bytesPerRow },
			[displayWidth, displayHeight]
		);
		device.queue.submit([copyEnc.finish()]);

		await readBuffer.mapAsync(GPUMapMode.READ);
		const mapped = new Uint16Array(readBuffer.getMappedRange().slice(0));
		readBuffer.unmap();

		const resolvedRgba = new Uint8ClampedArray(displayWidth * displayHeight * 4);
		const strideU16 = bytesPerRow / 2;
		let nonZeroPixels = 0;
		let maxChannelDiff = 0;
		let sumLumaDiff = 0;

		for (let y = 0; y < displayHeight; y += 1) {
			for (let x = 0; x < displayWidth; x += 1) {
				const off = y * strideU16 + x * 4;
				const r = f16ToF32(mapped[off + 0]);
				const g = f16ToF32(mapped[off + 1]);
				const b = f16ToF32(mapped[off + 2]);
				const o = (y * displayWidth + x) * 4;
				const rr = Math.round(Math.max(0, Math.min(1, r)) * 255);
				const gg = Math.round(Math.max(0, Math.min(1, g)) * 255);
				const bb = Math.round(Math.max(0, Math.min(1, b)) * 255);
				resolvedRgba[o + 0] = rr;
				resolvedRgba[o + 1] = gg;
				resolvedRgba[o + 2] = bb;
				resolvedRgba[o + 3] = 255;

				if (rr + gg + bb > 0) nonZeroPixels += 1;

				const sx = Math.min(renderWidth - 1, Math.floor((x / displayWidth) * renderWidth));
				const sy = Math.min(renderHeight - 1, Math.floor((y / displayHeight) * renderHeight));
				const si = (sy * renderWidth + sx) * 4;
				const dr = Math.abs(r - lastCurrF32[si + 0]);
				const dg = Math.abs(g - lastCurrF32[si + 1]);
				const db = Math.abs(b - lastCurrF32[si + 2]);
				maxChannelDiff = Math.max(maxChannelDiff, dr, dg, db);
				sumLumaDiff += Math.abs(
					0.2126 * (r - lastCurrF32[si + 0]) +
					0.7152 * (g - lastCurrF32[si + 1]) +
					0.0722 * (b - lastCurrF32[si + 2])
				);
			}
		}

		const elapsedMs = Number((performance.now() - t0).toFixed(2));
		const meanLumaDiff = Number((sumLumaDiff / totalDisplayPixels).toFixed(5));
		const ok = nonZeroPixels === totalDisplayPixels && Number.isFinite(meanLumaDiff) && meanLumaDiff < 0.25;

		device.destroy();
		device = null;

		return {
			status: ok ? 'PASS' : 'FAIL',
			backend: 'webgpu',
			adapterName,
			renderWidth,
			renderHeight,
			displayWidth,
			displayHeight,
			framesRun: frames,
			elapsedMs,
			meanLumaDiff,
			maxChannelDiff: Number(maxChannelDiff.toFixed(5)),
			nonZeroPixels,
			totalDisplayPixels,
			currRgba: toRgba8FromF32(lastCurrF32, renderWidth, renderHeight),
			resolvedRgba,
			error: ok ? null : `Unexpected readback: nonZero=${nonZeroPixels}/${totalDisplayPixels}, meanLumaDiff=${meanLumaDiff}`,
		};
	} catch (err) {
		device?.destroy();
		return {
			status: 'FAIL',
			backend: 'webgpu',
			adapterName: 'error',
			renderWidth,
			renderHeight,
			displayWidth,
			displayHeight,
			framesRun: 0,
			elapsedMs: Number((performance.now() - t0).toFixed(2)),
			meanLumaDiff: 0,
			maxChannelDiff: 0,
			nonZeroPixels: 0,
			totalDisplayPixels,
			currRgba: null,
			resolvedRgba: null,
			error: err instanceof Error ? err.message : String(err),
		};
	}
}
