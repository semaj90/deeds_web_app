/**
 * Adapter around `taau-resolve-v1.wgsl` (the only upscaler; its math is not repeated on the GPU here).
 *
 * Frame convention (image / canvas order, row 0 = TOP):
 *   color    RGBA float, display-encoded [0, 1], renderWidth x renderHeight
 *   depth    reversed-Z: larger = nearer, 0 = background
 *   motion   prevUV - currUV, unjittered, UV origin top-left
 *   jitter   pixel (x, y) was sampled at (x + 0.5 + jitterX, y + 0.5 + jitterY), render pixels
 *   reactive optional [0, 1]
 * Output is demonstrative rendering only.
 */
import {
	DEFAULT_TAAU_PARAMS_V1,
	TAAU_UNIFORM_BYTES_V1,
	packTaauUniformsV1,
	karisWeightV1,
	rgbToYCoCgV1,
	yCoCgToRgbV1,
	type Vec3
} from './taau-resolve-v1.js';
import taauWgslSource from './taau-resolve-v1.wgsl?raw';

export interface TaauFrameV1 {
	color: Float32Array;
	depth: Float32Array;
	motion: Float32Array;
	reactive?: Float32Array;
	jitterX: number;
	jitterY: number;
}

export interface TaauSizeV1 {
	renderWidth: number;
	renderHeight: number;
	displayWidth: number;
	displayHeight: number;
}

/** Any prevUV offset that leaves [0, 1]; the shader then takes the current sample (alpha = 1). */
export const TAAU_OFFSCREEN_MOTION_V1 = 2;

export function assertTaauFrameV1(frame: TaauFrameV1, size: TaauSizeV1): void {
	const n = size.renderWidth * size.renderHeight;
	const check = (name: string, got: number, want: number) => {
		if (got !== want) throw new RangeError(`TAAU_${name}_LENGTH:${got}!=${want}`);
	};
	check('COLOR', frame.color.length, n * 4);
	check('DEPTH', frame.depth.length, n);
	check('MOTION', frame.motion.length, n * 2);
	if (frame.reactive) check('REACTIVE', frame.reactive.length, n);
	if (!Number.isFinite(frame.jitterX) || !Number.isFinite(frame.jitterY)) {
		throw new RangeError('TAAU_JITTER_INVALID');
	}
}

export interface TaauCameraStateV1 {
	position: readonly [number, number, number];
	forward: readonly [number, number, number];
	fovDeg: number;
}

export const TAAU_CUT_LIMITS_V1 = { distance: 3, angleDeg: 12, fovDeg: 3 };

/** A jump too large to be one frame of a continuous move. No previous camera counts as a cut. */
export function isCameraCutV1(
	prev: TaauCameraStateV1 | null,
	curr: TaauCameraStateV1,
	limits = TAAU_CUT_LIMITS_V1
): boolean {
	if (!prev) return true;
	const moved = Math.hypot(...curr.position.map((v, i) => v - prev.position[i]));
	const dot = curr.forward.reduce((s, v, i) => s + v * prev.forward[i], 0);
	const angle = (Math.acos(Math.max(-1, Math.min(1, dot))) * 180) / Math.PI;
	return moved > limits.distance || angle > limits.angleDeg || Math.abs(curr.fovDeg - prev.fovDeg) > limits.fovDeg;
}

/** True for a bare key press outside text entry. */
export function isTaauShortcutV1(
	event: {
		key: string;
		ctrlKey?: boolean;
		metaKey?: boolean;
		altKey?: boolean;
		repeat?: boolean;
		defaultPrevented?: boolean;
		isComposing?: boolean;
		target?: unknown;
	},
	key = 'u'
): boolean {
	if (event.ctrlKey || event.metaKey || event.altKey || event.repeat) return false;
	if (event.defaultPrevented || event.isComposing) return false;
	if (event.key.toLowerCase() !== key.toLowerCase()) return false;
	const el = event.target as
		| { tagName?: string; isContentEditable?: boolean; closest?: (s: string) => unknown }
		| null
		| undefined;
	if (!el) return true;
	if (el.isContentEditable) return false;
	if (['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName ?? '')) return false;
	return !el.closest?.('[role="textbox"], [role="combobox"], [contenteditable="true"]');
}

/**
 * CPU mirror of the WGSL pass, for tests and as a parity oracle. Includes the jitter-distance weight,
 * which `taauBlendPixelCpuV1` leaves out. Float64, so compare with a tolerance. Not for live use.
 * `history` is display-size RGBA; null means reset.
 */
export function resolveTaauCpuV1(
	frame: TaauFrameV1,
	history: Float32Array | null,
	size: TaauSizeV1
): Float32Array {
	assertTaauFrameV1(frame, size);
	const { renderWidth: rw, renderHeight: rh, displayWidth: dw, displayHeight: dh } = size;
	const p = DEFAULT_TAAU_PARAMS_V1;
	const out = new Float32Array(dw * dh * 4);
	const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
	const load = (x: number, y: number): Vec3 => {
		const i = (clamp(y, 0, rh - 1) * rw + clamp(x, 0, rw - 1)) * 4;
		return [frame.color[i], frame.color[i + 1], frame.color[i + 2]];
	};
	// Bilinear, clamp-to-edge, as the shader's history sampler.
	const sample = (u: number, v: number): Vec3 => {
		const x = u * dw - 0.5;
		const y = v * dh - 0.5;
		const x0 = Math.floor(x);
		const y0 = Math.floor(y);
		const fx = x - x0;
		const fy = y - y0;
		const at = (ax: number, ay: number, c: number) =>
			history![(clamp(ay, 0, dh - 1) * dw + clamp(ax, 0, dw - 1)) * 4 + c];
		return [0, 1, 2].map(
			(c) =>
				(at(x0, y0, c) * (1 - fx) + at(x0 + 1, y0, c) * fx) * (1 - fy) +
				(at(x0, y0 + 1, c) * (1 - fx) + at(x0 + 1, y0 + 1, c) * fx) * fy
		) as Vec3;
	};
	const catmullRom = (u: number, v: number): Vec3 => {
		const axis = (s: number, n: number) => {
			const tc = Math.floor(s * n - 0.5) + 0.5;
			const f = s * n - tc;
			const w0 = f * f - 0.5 * (f ** 3 + f);
			const w1 = 1.5 * f ** 3 - 2.5 * f * f + 1;
			const w3 = 0.5 * (f ** 3 - f * f);
			const w2 = 1 - w0 - w1 - w3;
			const w12 = w1 + w2;
			return {
				w0,
				w12,
				w3,
				t0: (tc - 1) / n,
				t12: (tc + w2 / Math.max(w12, 1e-5)) / n,
				t3: (tc + 2) / n
			};
		};
		const x = axis(u, dw);
		const y = axis(v, dh);
		const taps: [number, number, number][] = [
			[x.t12, y.t0, x.w12 * y.w0],
			[x.t0, y.t12, x.w0 * y.w12],
			[x.t12, y.t12, x.w12 * y.w12],
			[x.t3, y.t12, x.w3 * y.w12],
			[x.t12, y.t3, x.w12 * y.w3]
		];
		const sum: Vec3 = [0, 0, 0];
		let weight = 0;
		for (const [tu, tv, w] of taps) {
			const c = sample(tu, tv);
			for (let k = 0; k < 3; k++) sum[k] += c[k] * w;
			weight += w;
		}
		return sum.map((s) => Math.max(0, s / Math.max(weight, 1e-5))) as Vec3;
	};

	for (let y = 0; y < dh; y++) {
		for (let x = 0; x < dw; x++) {
			const u = (x + 0.5) / dw;
			const v = (y + 0.5) / dh;
			const px = u * rw - 0.5 - frame.jitterX;
			const py = v * rh - 0.5 - frame.jitterY;
			const cx = clamp(Math.round(px), 0, rw - 1);
			const cy = clamp(Math.round(py), 0, rh - 1);
			const curr = load(cx, cy);
			const o = (y * dw + x) * 4;
			out[o + 3] = 1;
			if (!history) {
				out.set(curr, o);
				continue;
			}
			let best = -1;
			let at = cy * rw + cx;
			for (let dy = -1; dy <= 1; dy++) {
				for (let dx = -1; dx <= 1; dx++) {
					const i = clamp(cy + dy, 0, rh - 1) * rw + clamp(cx + dx, 0, rw - 1);
					if (frame.depth[i] > best) {
						best = frame.depth[i];
						at = i;
					}
				}
			}
			const mx = frame.motion[at * 2];
			const my = frame.motion[at * 2 + 1];
			const pu = u + mx;
			const pv = v + my;
			const outside = pu < 0 || pu > 1 || pv < 0 || pv > 1;

			const m1 = [0, 0, 0];
			const m2 = [0, 0, 0];
			let wSum = 0;
			for (let dy = -1; dy <= 1; dy++) {
				for (let dx = -1; dx <= 1; dx++) {
					const c = load(cx + dx, cy + dy);
					const w = karisWeightV1(c);
					const ycg = rgbToYCoCgV1(c);
					for (let k = 0; k < 3; k++) {
						m1[k] += ycg[k] * w;
						m2[k] += ycg[k] * ycg[k] * w;
					}
					wSum += w;
				}
			}
			const gamma =
				p.gammaMax + (p.gammaMin - p.gammaMax) * clamp(Math.hypot(mx * dw, my * dh) * p.motionScale, 0, 1);
			const hist = rgbToYCoCgV1(catmullRom(clamp(pu, 0, 1), clamp(pv, 0, 1)));
			const clipped = hist.map((h, k) => {
				const mu = m1[k] / Math.max(wSum, 1e-5);
				const sigma = Math.sqrt(Math.max(m2[k] / Math.max(wSum, 1e-5) - mu * mu, 0));
				return clamp(h, mu - gamma * sigma, mu + gamma * sigma);
			}) as Vec3;
			const rgb = yCoCgToRgbV1(clipped).map((c) => Math.max(0, c));
			const fract = (a: number) => a - Math.floor(a);
			const dist = Math.hypot(fract(px + 0.5) - 0.5, fract(py + 0.5) - 0.5);
			const reactive = clamp(frame.reactive?.[cy * rw + cx] ?? 0, 0, p.reactiveClamp);
			const alpha = outside
				? 1
				: clamp(p.baseAlpha * clamp(1 - dist * 0.5, 0.5, 1) + reactive * (1 - p.baseAlpha), 0, 1);
			for (let k = 0; k < 3; k++) out[o + k] = rgb[k] + (curr[k] - rgb[k]) * alpha;
		}
	}
	return out;
}

export interface TaauUpscalerV1 {
	readonly size: TaauSizeV1;
	/** Returns display-size RGBA, top row first. The first call after create or reset ignores history. */
	resolve(frame: TaauFrameV1): Promise<Uint8ClampedArray<ArrayBuffer>>;
	reset(): void;
	dispose(): void;
}

export type TaauCreateResultV1 =
	| { ok: true; upscaler: TaauUpscalerV1 }
	| { ok: false; reason: string };

function halfToByte(h: number): number {
	const e = (h >> 10) & 31;
	const f = h & 1023;
	if (h & 0x8000) return 0;
	const v = e === 0 ? f * 2 ** -24 : e === 31 ? 1 : 2 ** (e - 15) * (1 + f / 1024);
	return v * 255;
}

/** `gpu` is injectable for tests; defaults to `navigator.gpu`. Never throws: check `ok`. */
export async function createTaauUpscalerV1(
	size: TaauSizeV1,
	gpu: GPU | undefined = typeof navigator === 'undefined' ? undefined : navigator.gpu
): Promise<TaauCreateResultV1> {
	const fail = (reason: string): TaauCreateResultV1 => ({ ok: false, reason: `TAAU unavailable: ${reason}` });
	const { renderWidth: rw, renderHeight: rh, displayWidth: dw, displayHeight: dh } = size;
	if (![rw, rh, dw, dh].every((n) => Number.isInteger(n) && n > 0) || rw > dw || rh > dh) {
		return fail(`invalid size ${rw}x${rh} -> ${dw}x${dh}`);
	}
	if (!gpu) return fail('this browser has no WebGPU (navigator.gpu)');
	let device: GPUDevice | undefined;
	try {
		const adapter = await gpu.requestAdapter();
		if (!adapter) return fail('no WebGPU adapter');
		const dev = (device = await adapter.requestDevice());
		let lost = '';
		void dev.lost?.then((info) => (lost = info.message || info.reason));

		dev.pushErrorScope('validation');
		const pipeline = dev.createComputePipeline({
			layout: 'auto',
			compute: { module: dev.createShaderModule({ code: taauWgslSource }), entryPoint: 'main' }
		});
		const texture = (w: number, h: number, format: GPUTextureFormat, usage: number) =>
			dev.createTexture({ size: [w, h], format, usage });
		const inUsage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST;
		const color = texture(rw, rh, 'rgba32float', inUsage);
		const depth = texture(rw, rh, 'r32float', inUsage);
		const motion = texture(rw, rh, 'rg32float', inUsage);
		const reactive = texture(rw, rh, 'r8unorm', inUsage);
		const outUsage =
			GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC;
		let history = texture(dw, dh, 'rgba16float', outUsage);
		let target = texture(dw, dh, 'rgba16float', outUsage);
		const uniforms = dev.createBuffer({
			size: TAAU_UNIFORM_BYTES_V1,
			usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
		});
		const bytesPerRow = Math.ceil((dw * 8) / 256) * 256;
		const readback = dev.createBuffer({
			size: bytesPerRow * dh,
			usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ
		});
		const sampler = dev.createSampler({ magFilter: 'linear', minFilter: 'linear' });
		const error = await dev.popErrorScope();
		if (error) {
			dev.destroy();
			return fail(error.message);
		}

		const offscreen = new Float32Array(rw * rh * 2).fill(TAAU_OFFSCREEN_MOTION_V1);
		const mask = new Uint8Array(rw * rh);
		let fresh = true;
		let disposed = false;
		let queue: Promise<unknown> = Promise.resolve();

		const run = async (frame: TaauFrameV1) => {
			if (disposed) throw new Error('TAAU_DISPOSED');
			if (lost) throw new Error(`TAAU_DEVICE_LOST:${lost}`);
			const write = (t: GPUTexture, data: Float32Array | Uint8Array, bytes: number) =>
				dev.queue.writeTexture(
					{ texture: t },
					data as Float32Array<ArrayBuffer>,
					{ bytesPerRow: rw * bytes },
					[rw, rh]
				);
			write(color, frame.color, 16);
			write(depth, frame.depth, 4);
			// Reset without touching the shader: off-screen history coordinates force alpha = 1.
			write(motion, fresh ? offscreen : frame.motion, 8);
			for (let i = 0; i < mask.length; i++) {
				mask[i] = Math.round(Math.max(0, Math.min(1, frame.reactive?.[i] ?? 0)) * 255);
			}
			write(reactive, mask, 1);
			dev.queue.writeBuffer(
				uniforms,
				0,
				packTaauUniformsV1({ ...size, jitterX: frame.jitterX, jitterY: frame.jitterY, ...DEFAULT_TAAU_PARAMS_V1 })
			);
			const views = [color, depth, motion, reactive, history].map((t) => t.createView());
			const bindGroup = dev.createBindGroup({
				layout: pipeline.getBindGroupLayout(0),
				entries: [
					{ binding: 0, resource: { buffer: uniforms } },
					...views.map((resource, i) => ({ binding: i + 1, resource })),
					{ binding: 6, resource: sampler },
					{ binding: 7, resource: target.createView() }
				]
			});
			const encoder = dev.createCommandEncoder();
			const pass = encoder.beginComputePass();
			pass.setPipeline(pipeline);
			pass.setBindGroup(0, bindGroup);
			pass.dispatchWorkgroups(Math.ceil(dw / 8), Math.ceil(dh / 8));
			pass.end();
			encoder.copyTextureToBuffer({ texture: target }, { buffer: readback, bytesPerRow }, [dw, dh]);
			dev.queue.submit([encoder.finish()]);
			[history, target] = [target, history];
			fresh = false;

			await readback.mapAsync(GPUMapMode.READ);
			const half = new Uint16Array(readback.getMappedRange());
			const rgba = new Uint8ClampedArray(dw * dh * 4);
			for (let y = 0; y < dh; y++) {
				let from = (y * bytesPerRow) / 2;
				let to = y * dw * 4;
				for (let x = 0; x < dw; x++, from += 4, to += 4) {
					rgba[to] = halfToByte(half[from]);
					rgba[to + 1] = halfToByte(half[from + 1]);
					rgba[to + 2] = halfToByte(half[from + 2]);
					rgba[to + 3] = 255;
				}
			}
			readback.unmap();
			return rgba;
		};

		return {
			ok: true,
			upscaler: {
				size: { ...size },
				resolve(frame) {
					assertTaauFrameV1(frame, size);
					// One readback buffer, so calls run in order.
					const next = queue.then(() => run(frame));
					queue = next.catch(() => {});
					return next;
				},
				reset: () => {
					fresh = true;
				},
				dispose: () => {
					disposed = true;
					dev.destroy();
				}
			}
		};
	} catch (error) {
		device?.destroy();
		return fail(error instanceof Error ? error.message : String(error));
	}
}
