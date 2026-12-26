// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { quantizeRgbaToIndexed4BppV1 } from './indexed-palette-texture-v1.js';
import { summarizeIndexedTilesV1 } from './indexed-tile-summary-v1.js';

/** Opaque red everywhere except pixels the predicate clears. */
function texture(width: number, height: number, clear: (x: number, y: number) => boolean) {
	const rgba = new Uint8Array(width * height * 4);
	for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (!clear(x, y)) rgba.set([200, 30, 30, 255], (y * width + x) * 4);
	return quantizeRgbaToIndexed4BppV1(width, height, rgba);
}

describe('summarizeIndexedTilesV1', () => {
	it('finds repeated tiles and measures coverage without changing the texture', () => {
		const source = texture(24, 8, (x) => x >= 16);
		const before = source.packedIndices.slice();
		const summary = summarizeIndexedTilesV1(source);
		expect(summary).toMatchObject({ columns: 3, rows: 1, uniqueTiles: 2 });
		expect(summary.opaqueCoverage).toBeCloseTo(2 / 3);
		expect(summary.tiles.map((tile) => tile.opaquePixels)).toEqual([64, 64, 0]);
		expect(summary.tiles[2].histogram).toEqual({ 0: 64 });
		expect(source.packedIndices).toEqual(before);
	});

	it('keeps real sizes at the edges, including odd widths', () => {
		const summary = summarizeIndexedTilesV1(texture(9, 9, () => false));
		expect(summary.tiles.map((tile) => tile.contentKey.split(':')[0])).toEqual(['8x8', '1x8', '8x1', '1x1']);
		expect(summary.tiles.reduce((sum, tile) => sum + tile.opaquePixels, 0)).toBe(81);
	});

	it('separates tiles that share a histogram but differ in layout', () => {
		expect(summarizeIndexedTilesV1(texture(16, 8, (x, y) => (x < 8 ? y === 0 : x === 8))).uniqueTiles).toBe(2);
	});

	it('rejects a truncated buffer', () => {
		const source = texture(8, 8, () => false);
		expect(() => summarizeIndexedTilesV1({ ...source, packedIndices: source.packedIndices.slice(1) })).toThrow(/byte count/);
	});
});
