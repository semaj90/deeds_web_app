// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
	TAAU_PRESETS_V1,
	clampTaauReactiveMaskV1,
	computeTaauPresetMetricsV1,
	generateHalton23JitterSequenceV1,
	haltonSampleV1
} from './taau-presets-v1.js';

describe('taau-presets-v1 (pure Halton 8s² & negative mip-bias math, zero GPU)', () => {
	it('matches all 7 canonical TAAU preset dimensions, Halton phases, savings, and mip biases', () => {
		expect(TAAU_PRESETS_V1).toHaveLength(7);

		expect(computeTaauPresetMetricsV1('native_traa')).toMatchObject({
			renderWidth: 1920,
			renderHeight: 1080,
			shadedPixelSavingsPct: 0,
			haltonPhases: 8,
			conservativeMipBias: 0,
			fsr2DlssMipBias: -1
		});
		expect(computeTaauPresetMetricsV1('quality')).toMatchObject({
			renderWidth: 2560,
			renderHeight: 1440,
			shadedPixelSavingsPct: 55.6,
			haltonPhases: 18,
			conservativeMipBias: -0.58,
			fsr2DlssMipBias: -1.58
		});
		expect(computeTaauPresetMetricsV1('balanced')).toMatchObject({
			renderWidth: 2259,
			renderHeight: 1271,
			haltonPhases: 24,
			conservativeMipBias: -0.77,
			fsr2DlssMipBias: -1.77
		});
		expect(computeTaauPresetMetricsV1('performance')).toMatchObject({
			renderWidth: 1920,
			renderHeight: 1080,
			shadedPixelSavingsPct: 75,
			haltonPhases: 32,
			conservativeMipBias: -1,
			fsr2DlssMipBias: -2
		});
		expect(computeTaauPresetMetricsV1('ultra_performance')).toMatchObject({
			renderWidth: 1280,
			renderHeight: 720,
			shadedPixelSavingsPct: 88.9,
			haltonPhases: 72,
			conservativeMipBias: -1.58,
			fsr2DlssMipBias: -2.58
		});
	});

	it('generates deterministic centered Halton (2,3) jitter samples and clamps reactive masks', () => {
		expect(haltonSampleV1(1, 2)).toBeCloseTo(0.5);
		expect(haltonSampleV1(2, 2)).toBeCloseTo(0.25);
		expect(haltonSampleV1(1, 3)).toBeCloseTo(1 / 3);
		const seq = generateHalton23JitterSequenceV1(8);
		expect(seq).toHaveLength(8);
		for (const [jx, jy] of seq) {
			expect(jx).toBeGreaterThanOrEqual(-0.5);
			expect(jx).toBeLessThan(0.5);
			expect(jy).toBeGreaterThanOrEqual(-0.5);
			expect(jy).toBeLessThan(0.5);
		}
		expect(clampTaauReactiveMaskV1(1.5)).toBe(0.9);
		expect(clampTaauReactiveMaskV1(-0.2)).toBe(0);
		expect(clampTaauReactiveMaskV1(Number.NaN)).toBe(0);
	});
});
