// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { decodeIndexed4BppToRgbaV1 } from '$lib/splat/indexed-palette-texture-v1.js';
import { createTileBudgetCacheV1 } from '$lib/splat/n64-tile-budget-cache-v1.js';
import { buildProceduralTileV1, buildTileUploadV1, type ProceduralTileOptionsV1 } from './procedural-tiles-v1.js';

const brick: ProceduralTileOptionsV1 = { pattern: 'brick', seed: 829145, width: 32, height: 32, colors: [3, 2, 6] };

describe('procedural tiles v1', () => {
	it('is deterministic per seed for both patterns', () => {
		for (const pattern of ['brick', 'speckle'] as const) {
			const a = buildProceduralTileV1({ ...brick, pattern });
			const b = buildProceduralTileV1({ ...brick, pattern });
			const c = buildProceduralTileV1({ ...brick, pattern, seed: 1 });
			expect(a.indexed.packedIndices).toEqual(b.indexed.packedIndices);
			expect(a.key).toBe(b.key);
			expect(c.indexed.packedIndices).not.toEqual(a.indexed.packedIndices);
			expect(c.key).not.toBe(a.key);
		}
	});

	it('uses only the requested palette indices', () => {
		const used = new Set<number>();
		for (const byte of buildProceduralTileV1(brick).indexed.packedIndices) used.add(byte & 0x0f).add(byte >>> 4);
		expect([...used].sort((a, b) => a - b)).toEqual([2, 3, 6]);
	});

	it('pads upload rows to 256 bytes and keeps the decoded texels', () => {
		for (const [width, height, pitch] of [[8, 8, 256], [64, 16, 256]] as const) {
			const { indexed } = buildProceduralTileV1({ ...brick, width, height });
			const upload = buildTileUploadV1(indexed);
			const rgba = decodeIndexed4BppToRgbaV1(indexed);
			expect(upload.bytesPerRow).toBe(pitch);
			expect(upload.data.byteLength).toBe(pitch * height);
			for (let y = 0; y < height; y++) {
				const row = upload.data.subarray(y * pitch, (y + 1) * pitch);
				expect(Array.from(row.subarray(0, width * 4))).toEqual(Array.from(rgba.subarray(y * width * 4, (y + 1) * width * 4)));
				expect(row.subarray(width * 4).every((v) => v === 0)).toBe(true);
			}
		}
	});

	it('charges index and palette bytes against the tile budget cache', () => {
		const first = buildProceduralTileV1({ ...brick, width: 64, height: 64 });
		expect(first.indexed.packedIndices.byteLength).toBe(2048);
		expect(first.packedBytes).toBe(2048 + 64);
		const cache = createTileBudgetCacheV1<typeof first>(2 * first.packedBytes);
		for (const seed of [1, 2, 3]) {
			const tile = buildProceduralTileV1({ ...brick, width: 64, height: 64, seed });
			cache.put(tile.key, tile, tile.packedBytes);
		}
		expect(cache.stats()).toMatchObject({ count: 2, bytes: 2 * first.packedBytes, evictions: 1 });
	});

	it('rejects oversize tiles, bad seeds and unknown palette indices', () => {
		expect(() => buildProceduralTileV1({ ...brick, width: 128 })).toThrow('PROCEDURAL_TILE_SIZE_INVALID');
		expect(() => buildProceduralTileV1({ ...brick, height: 12 })).toThrow('PROCEDURAL_TILE_SIZE_INVALID');
		expect(() => buildProceduralTileV1({ ...brick, seed: -1 })).toThrow('PROCEDURAL_TILE_SEED_INVALID');
		expect(() => buildProceduralTileV1({ ...brick, colors: [3, 2, 16] })).toThrow('PROCEDURAL_TILE_COLOR_INVALID');
	});
});
