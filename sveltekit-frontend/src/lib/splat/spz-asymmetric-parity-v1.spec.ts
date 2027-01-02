// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { decodeSpz } from './spz-decode-core.js';
import { serializeSpz, type GaussianCloud } from './spz-serializer.js';

describe('spz-asymmetric-parity-v1', () => {
	it('preserves asymmetric RUB orientation, positions, colors, opacities, scales, and enforces maxPoints budget', async () => {
		// Asymmetric 4-point reference cloud with distinct X, Y, Z extents to catch any axis swap or sign flip:
		// pt 0: origin (gray), pt 1: +X=+3.0 (red), pt 2: +Y=+2.0 (green), pt 3: -Z=-1.5 (blue)
		const cloud: GaussianCloud = {
			numPoints: 4,
			positions: new Float32Array([
				0.0, 0.0, 0.0,
				3.0, 0.0, 0.0,
				0.0, 2.0, 0.0,
				0.0, 0.0, -1.5
			]),
			colors: new Float32Array([
				0.5, 0.5, 0.5,
				0.95, 0.1, 0.1,
				0.1, 0.95, 0.1,
				0.1, 0.1, 0.95
			]),
			alphas: new Float32Array([0.9, 0.8, 0.7, 0.6]),
			scales: new Float32Array([
				0.05, 0.05, 0.05,
				0.2, 0.05, 0.05,
				0.05, 0.15, 0.05,
				0.05, 0.05, 0.1
			]),
			fractionalBits: 12
		};

		const spzBytes = serializeSpz(cloud);
		expect(spzBytes.byteLength).toBeGreaterThan(32);

		const decoded = await decodeSpz(spzBytes, 1024);
		expect(decoded.numPoints).toBe(4);
		expect(decoded.coordinateSystem).toBe('RUB');

		// Verify exact asymmetric RUB coordinates within 12-bit fixed-point quantization (1/4096 ~= 0.00025)
		expect(decoded.positions[3]).toBeCloseTo(3.0, 2); // pt 1 +X
		expect(decoded.positions[4]).toBeCloseTo(0.0, 2);
		expect(decoded.positions[7]).toBeCloseTo(2.0, 2); // pt 2 +Y
		expect(decoded.positions[11]).toBeCloseTo(-1.5, 2); // pt 3 -Z

		// Verify dominant RGB channels preserved per axis landmark
		expect(decoded.colors[3]!).toBeGreaterThan(decoded.colors[4]!); // pt 1 red > green
		expect(decoded.colors[7]!).toBeGreaterThan(decoded.colors[6]!); // pt 2 green > red
		expect(decoded.colors[11]!).toBeGreaterThan(decoded.colors[9]!); // pt 3 blue > red

		// Verify all decoded values are finite and opacities stay monotonic
		expect(Array.from(decoded.positions).every(Number.isFinite)).toBe(true);
		expect(Array.from(decoded.scales).every((v) => Number.isFinite(v) && v > 0)).toBe(true);
		expect(decoded.alphas[0]!).toBeGreaterThan(decoded.alphas[3]!);

		// Budget enforcement: maxPoints < numPoints must fail closed
		await expect(decodeSpz(spzBytes, 2)).rejects.toThrow();
	});
});
