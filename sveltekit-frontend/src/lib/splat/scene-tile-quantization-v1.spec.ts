import { describe, expect, it } from 'vitest';
import {
	dequantizeTileOffsetV1,
	maxTileRoundingErrorMetresV1,
	quantizeTileOffsetV1,
} from './scene-tile-quantization-v1';

describe('scene tile quantization v1', () => {
	it('matches the documented error bounds for a 100 m tile', () => {
		expect(maxTileRoundingErrorMetresV1(100, 16)).toBeCloseTo(0.000763, 6);
		expect(maxTileRoundingErrorMetresV1(100, 10)).toBeCloseTo(0.048876, 6);
	});

	it('keeps every round trip within the bound', () => {
		for (const bits of [1, 8, 10, 12, 16]) {
			const bound = maxTileRoundingErrorMetresV1(100, bits);
			for (let i = 0; i <= 1000; i++) {
				const x = i / 10;
				const back = dequantizeTileOffsetV1(quantizeTileOffsetV1(x, 100, bits), 100, bits);
				expect(Math.abs(back - x)).toBeLessThanOrEqual(bound + 1e-12);
			}
		}
	});

	it('maps the tile edges to the first and last value', () => {
		expect(quantizeTileOffsetV1(0, 100, 16)).toBe(0);
		expect(quantizeTileOffsetV1(100, 100, 16)).toBe(65535);
		expect(dequantizeTileOffsetV1(65535, 100, 16)).toBe(100);
	});

	it('rejects instead of clamping', () => {
		for (const x of [-0.001, 100.001, Number.NaN, Number.POSITIVE_INFINITY]) {
			expect(() => quantizeTileOffsetV1(x, 100, 16)).toThrow('COORDINATE_OUTSIDE_TILE');
		}
		for (const bits of [0, 17, 1.5]) {
			expect(() => quantizeTileOffsetV1(1, 100, bits)).toThrow('INVALID_COORDINATE_BITS');
		}
		expect(() => quantizeTileOffsetV1(1, 0, 16)).toThrow('INVALID_TILE_WIDTH');
		expect(() => dequantizeTileOffsetV1(1024, 100, 10)).toThrow('QUANTIZED_VALUE_OUT_OF_RANGE');
	});
});
