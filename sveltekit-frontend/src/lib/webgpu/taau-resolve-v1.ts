/**
 * TAAU (Temporal Anti-Aliasing Upsampling) v1 contract, 16B-aligned uniform packer,
 * Halton(2, 3) sub-pixel jitter sequence, and pure TypeScript CPU reference oracle.
 *
 * Designed to pair with `taau-resolve-v1.wgsl` inside Three.js / WebGPU viewports.
 * Note: For real-time 3D rendering only (requires per-pixel motion vectors and reversed-Z depth).
 */

export const TAAU_UNIFORM_BYTES_V1 = 48; // 3 x vec4<f32>, 16-byte WebGPU uniform alignment

export interface TaauUniformsV1 {
	renderWidth: number;
	renderHeight: number;
	displayWidth: number;
	displayHeight: number;
	jitterX: number;
	jitterY: number;
	baseAlpha: number;
	motionScale: number;
	gammaMin: number;
	gammaMax: number;
	reactiveClamp: number;
}

export const DEFAULT_TAAU_PARAMS_V1: Omit<
	TaauUniformsV1,
	'renderWidth' | 'renderHeight' | 'displayWidth' | 'displayHeight' | 'jitterX' | 'jitterY'
> = {
	baseAlpha: 0.1,
	motionScale: 0.25,
	gammaMin: 0.5,
	gammaMax: 2.0,
	reactiveClamp: 0.9,
};

/** Pack TaauUniformsV1 into a 48-byte (16B-aligned) little-endian Float32Array. */
export function packTaauUniformsV1(u: TaauUniformsV1): Float32Array<ArrayBuffer> {
	const out = new Float32Array(new ArrayBuffer(TAAU_UNIFORM_BYTES_V1));
	out[0] = u.renderWidth;
	out[1] = u.renderHeight;
	out[2] = u.displayWidth;
	out[3] = u.displayHeight;
	out[4] = u.jitterX;
	out[5] = u.jitterY;
	out[6] = u.baseAlpha;
	out[7] = u.motionScale;
	out[8] = u.gammaMin;
	out[9] = u.gammaMax;
	out[10] = u.reactiveClamp;
	out[11] = 0; // padding
	return out;
}

function halton(index: number, base: number): number {
	let f = 1;
	let r = 0;
	let i = index;
	while (i > 0) {
		f /= base;
		r += f * (i % base);
		i = Math.floor(i / base);
	}
	return r;
}

/**
 * Halton(2, 3) sub-pixel camera jitter in render pixels ([-0.5, +0.5]).
 * Pair with NDC projection offset: `(2 * jitterX / renderWidth, 2 * jitterY / renderHeight)`.
 */
export function haltonJitter2DV1(
	frameIndex: number,
	sequenceLength = 16
): { jitterX: number; jitterY: number } {
	const idx = ((Math.trunc(frameIndex) % sequenceLength) + sequenceLength) % sequenceLength + 1;
	return {
		jitterX: halton(idx, 2) - 0.5,
		jitterY: halton(idx, 3) - 0.5,
	};
}

export type Vec3 = [number, number, number];

export function lumaV1(c: Vec3): number {
	return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}

export function karisWeightV1(c: Vec3): number {
	return 1 / (1 + Math.max(lumaV1(c), 0));
}

export function rgbToYCoCgV1(rgb: Vec3): Vec3 {
	const y = 0.25 * rgb[0] + 0.5 * rgb[1] + 0.25 * rgb[2];
	const co = 0.5 * rgb[0] - 0.5 * rgb[2];
	const cg = -0.25 * rgb[0] + 0.5 * rgb[1] - 0.25 * rgb[2];
	return [y, co, cg];
}

export function yCoCgToRgbV1(ycg: Vec3): Vec3 {
	const t = ycg[0] - ycg[2];
	return [t + ycg[1], ycg[0] + ycg[2], t - ycg[1]];
}

export function dilateVelocityCpuV1(
	depthsReversedZ: number[],
	motionsXY: Array<[number, number]>,
	width: number,
	height: number,
	cx: number,
	cy: number
): [number, number] {
	let bestDepth = -1;
	let bestX = cx;
	let bestY = cy;
	for (let dy = -1; dy <= 1; dy += 1) {
		for (let dx = -1; dx <= 1; dx += 1) {
			const x = Math.max(0, Math.min(width - 1, cx + dx));
			const y = Math.max(0, Math.min(height - 1, cy + dy));
			const d = depthsReversedZ[y * width + x] ?? -1;
			if (d > bestDepth) {
				bestDepth = d;
				bestX = x;
				bestY = y;
			}
		}
	}
	return motionsXY[bestY * width + bestX] ?? [0, 0];
}

/** Pure CPU reference for stages 3–5 (Karis YCoCg stats, adaptive variance clip, reactive blend). */
export function taauBlendPixelCpuV1(input: {
	currNeighborhood: Vec3[];
	currCenter: Vec3;
	historyRgb: Vec3;
	motionPx: number;
	reactiveMask: number;
	outOfBounds?: boolean;
	baseAlpha?: number;
	motionScale?: number;
	gammaMin?: number;
	gammaMax?: number;
	reactiveClamp?: number;
}): { rgb: Vec3; gamma: number; alpha: number; clippedRgb: Vec3 } {
	const baseAlpha = input.baseAlpha ?? DEFAULT_TAAU_PARAMS_V1.baseAlpha;
	const motionScale = input.motionScale ?? DEFAULT_TAAU_PARAMS_V1.motionScale;
	const gammaMin = input.gammaMin ?? DEFAULT_TAAU_PARAMS_V1.gammaMin;
	const gammaMax = input.gammaMax ?? DEFAULT_TAAU_PARAMS_V1.gammaMax;
	const reactiveClamp = input.reactiveClamp ?? DEFAULT_TAAU_PARAMS_V1.reactiveClamp;

	let m1: Vec3 = [0, 0, 0];
	let m2: Vec3 = [0, 0, 0];
	let wSum = 0;
	for (const c of input.currNeighborhood) {
		const kw = karisWeightV1(c);
		const ycg = rgbToYCoCgV1(c);
		m1 = [m1[0] + ycg[0] * kw, m1[1] + ycg[1] * kw, m1[2] + ycg[2] * kw];
		m2 = [
			m2[0] + ycg[0] * ycg[0] * kw,
			m2[1] + ycg[1] * ycg[1] * kw,
			m2[2] + ycg[2] * ycg[2] * kw,
		];
		wSum += kw;
	}
	const invW = 1 / Math.max(wSum, 1e-5);
	const mu: Vec3 = [m1[0] * invW, m1[1] * invW, m1[2] * invW];
	const sigma: Vec3 = [
		Math.sqrt(Math.max(m2[0] * invW - mu[0] * mu[0], 0)),
		Math.sqrt(Math.max(m2[1] * invW - mu[1] * mu[1], 0)),
		Math.sqrt(Math.max(m2[2] * invW - mu[2] * mu[2], 0)),
	];

	const motionT = Math.max(0, Math.min(1, input.motionPx * motionScale));
	const gamma = gammaMax + (gammaMin - gammaMax) * motionT;
	const histYcg = rgbToYCoCgV1(input.historyRgb);
	const clippedYcg: Vec3 = [
		Math.max(mu[0] - gamma * sigma[0], Math.min(mu[0] + gamma * sigma[0], histYcg[0])),
		Math.max(mu[1] - gamma * sigma[1], Math.min(mu[1] + gamma * sigma[1], histYcg[1])),
		Math.max(mu[2] - gamma * sigma[2], Math.min(mu[2] + gamma * sigma[2], histYcg[2])),
	];
	const clippedRaw = yCoCgToRgbV1(clippedYcg);
	const clippedRgb: Vec3 = [
		Math.max(0, clippedRaw[0]),
		Math.max(0, clippedRaw[1]),
		Math.max(0, clippedRaw[2]),
	];

	const reactive = Math.max(0, Math.min(reactiveClamp, input.reactiveMask));
	const alpha = input.outOfBounds
		? 1
		: Math.max(0, Math.min(1, baseAlpha + reactive * (1 - baseAlpha)));

	const rgb: Vec3 = [
		clippedRgb[0] + (input.currCenter[0] - clippedRgb[0]) * alpha,
		clippedRgb[1] + (input.currCenter[1] - clippedRgb[1]) * alpha,
		clippedRgb[2] + (input.currCenter[2] - clippedRgb[2]) * alpha,
	];
	return { rgb, gamma, alpha, clippedRgb };
}
