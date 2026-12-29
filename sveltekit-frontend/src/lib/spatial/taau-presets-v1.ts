/**
 * Pure CPU math helpers for Three.js r186 WebGPU `TAAUNode` temporal anti-aliasing upsampling
 * presets (Halton 2,3 jitter sequence, phase count `8 * s²`, shaded-pixel savings, conservative
 * vs. FSR2/DLSS negative texture mip bias, and reactive-mask clamping for `ILLUSTRATIVE` overlays).
 *
 * Zero GPU / WebGPU / DOM dependencies — ready to plug into `three/webgpu` `RenderPipeline`
 * + `TAAUNode` + `SharpenNode` once GPU VRAM is free.
 */

export type TaauPresetIdV1 =
	| 'native_traa'
	| 'web_default'
	| 'ultra_quality'
	| 'quality'
	| 'balanced'
	| 'performance'
	| 'ultra_performance';

export interface TaauPresetSpecV1 {
	readonly id: TaauPresetIdV1;
	readonly label: string;
	readonly scaleFactor: number; // s = W_display / W_render (>= 1.0)
	readonly resolutionScale: number; // r = 1 / s (<= 1.0)
	readonly defaultDisplayWidth: number;
	readonly defaultDisplayHeight: number;
	readonly reactiveMaskClamp: number; // R8_UNORM clamp (FSR 2 ~0.9 for translucent overlays)
}

export const TAAU_PRESETS_V1: readonly TaauPresetSpecV1[] = Object.freeze([
	{ id: 'native_traa', label: 'Native TRAA', scaleFactor: 1.0, resolutionScale: 1.0, defaultDisplayWidth: 1920, defaultDisplayHeight: 1080, reactiveMaskClamp: 0.9 },
	{ id: 'web_default', label: 'Web Default', scaleFactor: 1.33, resolutionScale: 0.75, defaultDisplayWidth: 1920, defaultDisplayHeight: 1080, reactiveMaskClamp: 0.9 },
	{ id: 'ultra_quality', label: 'Ultra Quality', scaleFactor: 1.3, resolutionScale: 1 / 1.3, defaultDisplayWidth: 1920, defaultDisplayHeight: 1080, reactiveMaskClamp: 0.9 },
	{ id: 'quality', label: 'Quality', scaleFactor: 1.5, resolutionScale: 2 / 3, defaultDisplayWidth: 3840, defaultDisplayHeight: 2160, reactiveMaskClamp: 0.9 },
	{ id: 'balanced', label: 'Balanced', scaleFactor: 1.7, resolutionScale: 1 / 1.7, defaultDisplayWidth: 3840, defaultDisplayHeight: 2160, reactiveMaskClamp: 0.9 },
	{ id: 'performance', label: 'Performance', scaleFactor: 2.0, resolutionScale: 0.5, defaultDisplayWidth: 3840, defaultDisplayHeight: 2160, reactiveMaskClamp: 0.9 },
	{ id: 'ultra_performance', label: 'Ultra Performance', scaleFactor: 3.0, resolutionScale: 1 / 3, defaultDisplayWidth: 3840, defaultDisplayHeight: 2160, reactiveMaskClamp: 0.9 }
]);

export interface TaauDerivedMetricsV1 {
	readonly presetId: TaauPresetIdV1;
	readonly displayWidth: number;
	readonly displayHeight: number;
	readonly renderWidth: number;
	readonly renderHeight: number;
	readonly scaleFactor: number;
	readonly shadedPixelSavingsPct: number;
	readonly haltonPhases: number; // ceil(8 * s^2)
	readonly conservativeMipBias: number; // log2(W_r / W_d)
	readonly fsr2DlssMipBias: number; // log2(W_r / W_d) - 1.0
	readonly reactiveMaskClamp: number;
}

/** Van der Corput radical inverse in base `b` (1-indexed `index >= 1`). */
export function haltonSampleV1(index: number, base: number): number {
	if (!Number.isInteger(index) || index < 1) throw new RangeError(`HALTON_INDEX_INVALID:${index}`);
	if (!Number.isInteger(base) || base < 2) throw new RangeError(`HALTON_BASE_INVALID:${base}`);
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

/** Centered sub-pixel Halton (2,3) projection jitter in `[-0.5, +0.5)` texels. */
export function generateHalton23JitterSequenceV1(phaseCount: number): Array<[number, number]> {
	if (!Number.isInteger(phaseCount) || phaseCount < 1 || phaseCount > 256) {
		throw new RangeError(`HALTON_PHASE_COUNT_INVALID:${phaseCount}`);
	}
	const out: Array<[number, number]> = [];
	for (let i = 1; i <= phaseCount; i++) {
		out.push([haltonSampleV1(i, 2) - 0.5, haltonSampleV1(i, 3) - 0.5]);
	}
	return out;
}

export function computeTaauPresetMetricsV1(
	presetOrId: TaauPresetSpecV1 | TaauPresetIdV1,
	displayWidth?: number,
	displayHeight?: number
): TaauDerivedMetricsV1 {
	const spec =
		typeof presetOrId === 'string'
			? TAAU_PRESETS_V1.find((p) => p.id === presetOrId)
			: presetOrId;
	if (!spec) throw new RangeError(`TAAU_PRESET_UNKNOWN:${String(presetOrId)}`);

	const dw = displayWidth ?? spec.defaultDisplayWidth;
	const dh = displayHeight ?? spec.defaultDisplayHeight;
	if (!Number.isFinite(dw) || !Number.isFinite(dh) || dw <= 0 || dh <= 0) {
		throw new RangeError(`TAAU_DISPLAY_DIMS_INVALID:${dw}x${dh}`);
	}

	const renderWidth = Math.max(1, Math.round(dw / spec.scaleFactor));
	const renderHeight = Math.max(1, Math.round(dh / spec.scaleFactor));
	const effectiveRatio = renderWidth / dw;
	const displayPixels = dw * dh;
	const renderPixels = renderWidth * renderHeight;
	const shadedPixelSavingsPct = Number(((1 - renderPixels / displayPixels) * 100).toFixed(1));
	const haltonPhases = Math.ceil(8 * spec.scaleFactor * spec.scaleFactor);
	const conservativeMipBias = Number(Math.log2(effectiveRatio).toFixed(2));
	const fsr2DlssMipBias = Number((Math.log2(effectiveRatio) - 1.0).toFixed(2));

	return {
		presetId: spec.id,
		displayWidth: dw,
		displayHeight: dh,
		renderWidth,
		renderHeight,
		scaleFactor: spec.scaleFactor,
		shadedPixelSavingsPct,
		haltonPhases,
		conservativeMipBias,
		fsr2DlssMipBias,
		reactiveMaskClamp: spec.reactiveMaskClamp
	};
}

/**
 * Clamp a reactive-mask value into `[0, 0.9]` per FSR 2 guidance so translucent `ILLUSTRATIVE`
 * sightlines/overlays leave no ghost trails across TAAU history reprojection.
 */
export function clampTaauReactiveMaskV1(value: number, maxClamp = 0.9): number {
	if (!Number.isFinite(value)) return 0;
	return Math.max(0, Math.min(maxClamp, value));
}
