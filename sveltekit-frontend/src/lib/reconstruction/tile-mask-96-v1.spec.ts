import { describe, expect, it } from 'vitest';
import { createTileMaskPairV1, recordTileResultV1, tileCellStateV1, tileIndexV1 } from './tile-mask-96-v1';

describe('4x4x6 tile masks', () => {
	it('uses 24 bytes and covers indices 0..95', () => {
		const pair = createTileMaskPairV1();
		expect(pair.observed.buffer.byteLength).toBe(24);
		expect([tileIndexV1(0, 0, 0), tileIndexV1(1, 0, 0), tileIndexV1(3, 3, 5)]).toEqual([0, 24, 95]);
	});

	it('keeps unobserved, failed and passed distinct', () => {
		const pair = createTileMaskPairV1();
		recordTileResultV1(pair, 95, true);
		recordTileResultV1(pair, 0, false);
		expect([95, 0, 1].map((i) => tileCellStateV1(pair, i))).toEqual(['passed', 'failed', 'unobserved']);
		recordTileResultV1(pair, 95, false);
		expect(tileCellStateV1(pair, 95)).toBe('failed');
	});

	it('rejects out-of-range coordinates', () => {
		expect(() => tileIndexV1(4, 0, 0)).toThrow(RangeError);
		expect(() => recordTileResultV1(createTileMaskPairV1(), 96, true)).toThrow(RangeError);
	});
});
