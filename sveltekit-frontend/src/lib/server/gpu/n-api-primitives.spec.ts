import { describe, expect, it } from 'vitest';
import {
	chunkScore,
	cosineBatchFlat,
	fastJsonExtractNumbers,
	fastJsonExtractPointer,
	fastJsonValidate,
	topKIndices,
} from './n-api-primitives.js';

describe('v3.0 N-API primitive contracts (flat contiguous buffers + CPU fallback)', () => {
	it('computes cosineBatchFlat over contiguous Float32Array without per-row allocations', () => {
		const query = new Float32Array([1, 0, 0]);
		const candidatesFlat = new Float32Array([
			1, 0, 0,
			0, 1, 0,
			1, 1, 0,
		]);
		const scores = cosineBatchFlat(query, candidatesFlat, 3);
		expect(scores).toHaveLength(3);
		expect(scores[0]).toBeCloseTo(1, 5);
		expect(scores[1]).toBeCloseTo(0, 5);
		expect(scores[2]).toBeCloseTo(Math.SQRT1_2, 5);
	});

	it('rejects malformed dimensions or unaligned flat candidate buffers', () => {
		expect(() => cosineBatchFlat(new Float32Array([1, 0]), new Float32Array([1, 0, 1]), 2)).toThrow(
			'CANDIDATES_FLAT_NOT_DIVISIBLE_BY_DIM'
		);
	});

	it('supports JSON pointer extraction, topKIndices, and chunkScore', () => {
		const raw = JSON.stringify({ meta: { scores: [0.2, 0.9, 0.5] } });
		expect(fastJsonValidate(raw)).toBe(true);
		expect(fastJsonExtractPointer<number[]>(raw, '/meta/scores')).toEqual([0.2, 0.9, 0.5]);
		expect(Array.from(fastJsonExtractNumbers(raw, '/meta/scores'))).toEqual([0.2, 0.9, 0.5]);
		expect(Array.from(topKIndices(new Float32Array([0.2, 0.9, 0.5]), 2))).toEqual([1, 2]);
		expect(chunkScore('PostgreSQL 18 JSONB snapshot', 'postgresql jsonb')).toBe(1);
	});
});
