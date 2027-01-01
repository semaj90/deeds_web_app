// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { rasterizeReferenceV1, type RasterTriangleV1 } from './scene-raster-reference-v1.js';

const upper: RasterTriangleV1 = [[0, 0, 0.5], [8, 0, 0.5], [8, 8, 0.5]];
const lower: RasterTriangleV1 = [[0, 0, 0.5], [8, 8, 0.5], [0, 8, 0.5]];
const covered = (ids: Int32Array, id?: number) => ids.filter((v) => (id === undefined ? v >= 0 : v === id)).length;

describe('CPU raster reference v1', () => {
	it('covers a split square exactly once, including pixels on the shared diagonal', () => {
		const a = covered(rasterizeReferenceV1(8, 8, [upper]).ids);
		const b = covered(rasterizeReferenceV1(8, 8, [lower]).ids);
		expect(a + b).toBe(64);
		expect(covered(rasterizeReferenceV1(8, 8, [upper, lower]).ids)).toBe(64);
	});
	it('gives the same coverage for either winding', () => {
		const reversed: RasterTriangleV1 = [upper[0], upper[2], upper[1]];
		expect(rasterizeReferenceV1(8, 8, [reversed]).ids).toEqual(rasterizeReferenceV1(8, 8, [upper]).ids);
	});
	it('keeps the nearer triangle whatever the draw order, and skips degenerate ones', () => {
		const far: RasterTriangleV1 = [[0, 0, 0.8], [8, 0, 0.8], [0, 8, 0.8]];
		const near: RasterTriangleV1 = [[0, 0, 0.2], [8, 0, 0.2], [0, 8, 0.2]];
		expect(covered(rasterizeReferenceV1(8, 8, [far, near]).ids, 0)).toBe(0);
		expect(covered(rasterizeReferenceV1(8, 8, [near, far]).ids, 1)).toBe(0);
		expect(covered(rasterizeReferenceV1(8, 8, [[[0, 0, 0], [4, 4, 0], [8, 8, 0]]]).ids)).toBe(0);
	});
	it('rejects bad sizes and vertices', () => {
		expect(() => rasterizeReferenceV1(0, 8, [])).toThrow('RASTER_SIZE_OUT_OF_RANGE');
		expect(() => rasterizeReferenceV1(8, 8, [[[NaN, 0, 0], [1, 0, 0], [0, 1, 0]]])).toThrow('RASTER_VERTEX_NOT_FINITE');
	});
});
