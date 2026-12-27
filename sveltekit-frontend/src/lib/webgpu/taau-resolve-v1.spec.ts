import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
	DEFAULT_TAAU_PARAMS_V1,
	TAAU_UNIFORM_BYTES_V1,
	dilateVelocityCpuV1,
	haltonJitter2DV1,
	karisWeightV1,
	packTaauUniformsV1,
	rgbToYCoCgV1,
	taauBlendPixelCpuV1,
	yCoCgToRgbV1,
	type Vec3,
} from './taau-resolve-v1.js';

describe('taau-resolve-v1 (WGSL + CPU oracle)', () => {
	it('packs uniforms to a 16-byte-aligned 48-byte Float32Array', () => {
		expect(TAAU_UNIFORM_BYTES_V1).toBe(48);
		expect(TAAU_UNIFORM_BYTES_V1 % 16).toBe(0);
		const packed = packTaauUniformsV1({
			renderWidth: 960,
			renderHeight: 540,
			displayWidth: 1920,
			displayHeight: 1080,
			jitterX: 0.25,
			jitterY: -0.1666667,
			...DEFAULT_TAAU_PARAMS_V1,
		});
		expect(packed.byteLength).toBe(48);
		expect(packed[0]).toBe(960);
		expect(packed[2]).toBe(1920);
		expect(packed[8]).toBe(0.5);
		expect(packed[9]).toBe(2.0);
		expect(packed[10]).toBeCloseTo(0.9, 6);
		expect(packed[11]).toBe(0);
	});

	it('generates Halton(2, 3) sub-pixel jitter within [-0.5, +0.5]', () => {
		for (let i = 0; i < 32; i += 1) {
			const { jitterX, jitterY } = haltonJitter2DV1(i);
			expect(jitterX).toBeGreaterThanOrEqual(-0.5);
			expect(jitterX).toBeLessThanOrEqual(0.5);
			expect(jitterY).toBeGreaterThanOrEqual(-0.5);
			expect(jitterY).toBeLessThanOrEqual(0.5);
		}
		expect(haltonJitter2DV1(0)).toEqual(haltonJitter2DV1(16));
	});

	it('round-trips RGB <-> YCoCg accurately and down-weights bright fireflies with Karis', () => {
		const sample: Vec3 = [0.73, 0.41, 0.19];
		const back = yCoCgToRgbV1(rgbToYCoCgV1(sample));
		expect(back[0]).toBeCloseTo(sample[0], 5);
		expect(back[1]).toBeCloseTo(sample[1], 5);
		expect(back[2]).toBeCloseTo(sample[2], 5);
		expect(karisWeightV1([10, 10, 10])).toBeLessThan(karisWeightV1([0.2, 0.2, 0.2]));
	});

	it('dilates foreground velocity from the closest (largest reversed-Z) neighbor', () => {
		const depths = [
			0.1, 0.1, 0.1,
			0.1, 0.2, 0.9, // closest foreground pixel at (2, 1)
			0.1, 0.1, 0.1,
		];
		const motions: Array<[number, number]> = Array.from({ length: 9 }, (_, i) =>
			i === 5 ? [0.05, -0.02] : [0, 0]
		);
		expect(dilateVelocityCpuV1(depths, motions, 3, 3, 1, 1)).toEqual([0.05, -0.02]);
	});

	it('widens variance clip at rest (gamma=2.0) and tightens under fast motion (gamma=0.5)', () => {
		const neighborhood: Vec3[] = [
			[0.4, 0.4, 0.4],
			[0.5, 0.5, 0.5],
			[0.45, 0.45, 0.45],
		];
		const atRest = taauBlendPixelCpuV1({
			currNeighborhood: neighborhood,
			currCenter: [0.45, 0.45, 0.45],
			historyRgb: [1.0, 1.0, 1.0], // stale bright ghost
			motionPx: 0,
			reactiveMask: 0,
		});
		const fast = taauBlendPixelCpuV1({
			currNeighborhood: neighborhood,
			currCenter: [0.45, 0.45, 0.45],
			historyRgb: [1.0, 1.0, 1.0],
			motionPx: 8,
			reactiveMask: 0.9,
		});
		expect(atRest.gamma).toBeCloseTo(2.0, 5);
		expect(fast.gamma).toBeCloseTo(0.5, 5);
		expect(fast.clippedRgb[0]).toBeLessThan(atRest.clippedRgb[0]);
		expect(fast.alpha).toBeGreaterThan(atRest.alpha);
	});

	it('falls back to 100% current sample when reprojected UV is out of bounds', () => {
		const res = taauBlendPixelCpuV1({
			currNeighborhood: [[0.2, 0.3, 0.4]],
			currCenter: [0.2, 0.3, 0.4],
			historyRgb: [1, 0, 0],
			motionPx: 0,
			reactiveMask: 0,
			outOfBounds: true,
		});
		expect(res.alpha).toBe(1);
		expect(res.rgb).toEqual([0.2, 0.3, 0.4]);
	});

	it('ships a valid 5-stage WGSL compute shader contract', () => {
		const wgsl = readFileSync(resolve(__dirname, 'taau-resolve-v1.wgsl'), 'utf8');
		expect(wgsl).toContain('@compute @workgroup_size(8, 8, 1)');
		expect(wgsl).toContain('fn dilateVelocity(');
		expect(wgsl).toContain('fn sampleHistoryCatmullRom(');
		expect(wgsl).toContain('fn karisWeight(');
		expect(wgsl).toContain('fn rgbToYCoCg(');
		expect(wgsl).toContain('clamp(histYcg, mu - gamma * sigma, mu + gamma * sigma)');
	});
});
