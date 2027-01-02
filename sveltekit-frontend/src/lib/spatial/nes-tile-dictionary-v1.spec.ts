import { describe, expect, it } from 'vitest';
import {
	NES_TILE_2BPP_BYTES_V1,
	CI4_TILE_4BPP_BYTES_V1,
	buildDeduplicatedTileDictionaryV1,
	packCi4Tile4bppV1,
	packNesTile2bppV1,
	reconstructFromTileDictionaryV1,
	unpackCi4Tile4bppV1,
	unpackNesTile2bppV1
} from './nes-tile-dictionary-v1.js';
import { generateMaterialIndicesV1 } from './procedural-material-bank-v1.js';

describe('nes-tile-dictionary-v1 (NES-TILE-01)', () => {
	it('round-trips 2bpp NES dual-bitplane tiles (16 B) and 4bpp CI4 tiles (32 B) bit-for-bit', () => {
		const pix2 = Uint8Array.from({ length: 64 }, (_, i) => (i * 3 + (i >> 3)) & 3);
		const packed2 = packNesTile2bppV1(pix2);
		expect(packed2.byteLength).toBe(NES_TILE_2BPP_BYTES_V1);
		expect(unpackNesTile2bppV1(packed2)).toEqual(pix2);

		const pix4 = Uint8Array.from({ length: 64 }, (_, i) => (i * 7) & 15);
		const packed4 = packCi4Tile4bppV1(pix4);
		expect(packed4.byteLength).toBe(CI4_TILE_4BPP_BYTES_V1);
		expect(unpackCi4Tile4bppV1(packed4)).toEqual(pix4);

		expect(() => packNesTile2bppV1(Uint8Array.from({ length: 64 }, () => 4))).toThrow(RangeError);
	});

	it('deduplicates repeated 8x8 tiles on procedural materials and reconstructs losslessly', () => {
		const brick = generateMaterialIndicesV1('brick', 64, 42);
		const dict4 = buildDeduplicatedTileDictionaryV1(brick, 64, 64, 4);
		expect(dict4.rawTileCount).toBe(64);
		expect(dict4.uniqueTileCount).toBeLessThanOrEqual(64);
		expect(dict4.savingsVsRgba8Pct).toBeGreaterThan(80);
		expect(reconstructFromTileDictionaryV1(dict4)).toEqual(brick);

		// Synthetic repeating 16x16 pattern with 4 distinct 8x8 quadrants tiled across 64x64 -> 4 unique tiles (16x dedup)
		const repeated = new Uint8Array(64 * 64);
		for (let y = 0; y < 64; y++) {
			for (let x = 0; x < 64; x++) {
				const quad = ((x >> 3) & 1) | (((y >> 3) & 1) << 1);
				repeated[y * 64 + x] = (quad === 0 ? x & 3 : quad === 1 ? y & 3 : quad === 2 ? (x + y) & 3 : (x ^ y) & 3);
			}
		}
		const dict2 = buildDeduplicatedTileDictionaryV1(repeated, 64, 64, 2);
		expect(dict2.uniqueTileCount).toBe(4);
		expect(dict2.dictionaryBytes).toBe(64); // 4 * 16 B
		expect(dict2.dedupRatio).toBeCloseTo(4 / 64, 4);
		expect(reconstructFromTileDictionaryV1(dict2)).toEqual(repeated);
	});
});
