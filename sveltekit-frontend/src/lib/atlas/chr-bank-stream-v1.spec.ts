// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { CHR_BANK_INDEX_BYTES_V1, chrAnimationTilesAtV1, createChrBankStreamV1 } from './chr-bank-stream-v1.js';
import { chrBankToIndexPixelsV1 } from './chr-bank-texture-v1.js';

const bankOf = (seed: number) => Uint8Array.from({ length: 8192 }, (_, index) => (index * 7 + seed) & 0xff);

describe('CHR bank stream', () => {
	it('shares one load, stays inside the byte budget and evicts the least recently used bank', async () => {
		const loadBank = vi.fn(async (id: string) => bankOf(Number(id)));
		const stream = createChrBankStreamV1({ maxBytes: CHR_BANK_INDEX_BYTES_V1 * 2, loadBank });
		const [first, same] = await Promise.all([stream.get('1'), stream.get('1')]);
		expect(first).toBe(same);
		expect(first).toEqual(chrBankToIndexPixelsV1(bankOf(1)));
		await stream.get('2');
		await stream.get('1');
		await stream.get('3');
		expect(stream.stats()).toMatchObject({ bytes: CHR_BANK_INDEX_BYTES_V1 * 2, count: 2, evictions: 1 });
		await stream.get('1');
		expect(loadBank).toHaveBeenCalledTimes(3);
		await stream.get('2');
		expect(loadBank).toHaveBeenCalledTimes(4);
	});

	it('does not cache a failed load and refuses a budget below one bank', async () => {
		const loadBank = vi.fn(async () => bankOf(1)).mockRejectedValueOnce(new Error('offline'));
		const stream = createChrBankStreamV1({ maxBytes: CHR_BANK_INDEX_BYTES_V1, loadBank });
		await expect(stream.get('1')).rejects.toThrow('offline');
		await expect(stream.get('1')).resolves.toHaveLength(CHR_BANK_INDEX_BYTES_V1);
		expect(() => createChrBankStreamV1({ maxBytes: 1024, loadBank })).toThrow('CHR_BANK_STREAM_BUDGET_TOO_SMALL');
	});

	it('plays animation frames as tile-ID data', () => {
		const animation = { bankId: '1', frameDurationMs: 100, loop: true, frames: [[0, 1], [2, 3], [511, 4]] };
		expect(chrAnimationTilesAtV1(animation, 0)).toEqual([0, 1]);
		expect(chrAnimationTilesAtV1(animation, 250)).toEqual([511, 4]);
		expect(chrAnimationTilesAtV1(animation, 300)).toEqual([0, 1]);
		expect(chrAnimationTilesAtV1({ ...animation, loop: false }, 9_000)).toEqual([511, 4]);
		expect(() => chrAnimationTilesAtV1({ ...animation, frames: [[512]] }, 0)).toThrow('CHR_ANIMATION_TILE_INVALID');
		expect(() => chrAnimationTilesAtV1({ ...animation, frames: [[1], [1, 2]] }, 0)).toThrow('CHR_ANIMATION_TILE_INVALID');
	});
});
