import { describe, expect, it } from 'vitest';
import {
	encodeTopology4dHilbertKeyV1,
	filterTopology4dHilbertRangeV1,
} from './hilbert-4d-hamming128-bridge-v1';

describe('hilbert-4d-hamming128-bridge-v1', () => {
	it('reuses hilbertIndexND for 4/8/12/16-bit 4D keys and exact box filtering', () => {
		expect(encodeTopology4dHilbertKeyV1([0, 0, 0, 0], 4)).toBe(0n);
		expect(encodeTopology4dHilbertKeyV1([0, 0, 0, 1], 8)).toBeGreaterThan(0n);

		const res = filterTopology4dHilbertRangeV1({
			bitsPerAxis: 4,
			minBox: [0, 0, 0, 0],
			maxBox: [1, 1, 1, 1],
			candidates: [
				{ id: 'in-1', sha256Identity: 'sha256:' + 'a'.repeat(64), coords4d: [0, 0, 0, 1] },
				{ id: 'out-1', sha256Identity: 'sha256:' + 'b'.repeat(64), coords4d: [15, 15, 15, 15] },
			],
		});
		expect(res.exactFilteredIds).toEqual(['in-1']);
		expect(res.exactFilteredIdentities).toEqual([{ id: 'in-1', sha256Identity: 'sha256:' + 'a'.repeat(64) }]);
		expect(res.localityOnly).toBe(true);
		expect(res.canonicalAuthority).toBe(false);
	});

	it('covers every box key exactly and falls back to the full keyspace when enumeration is too large', () => {
		for (const bitsPerAxis of [4, 8, 12, 16] as const) {
			expect(encodeTopology4dHilbertKeyV1([0, 0, 0, 0], bitsPerAxis)).toBe(0n);
		}
		const points = Array.from({ length: 16 ** 4 }, (_, n) => {
			const coords4d = [n >>> 12, (n >>> 8) & 15, (n >>> 4) & 15, n & 15] as const;
			return { id: `p${n}`, sha256Identity: `sha256:${String(n).padStart(64, 'a')}`, coords4d };
		});
		const exact = filterTopology4dHilbertRangeV1({
			candidates: points,
			minBox: [3, 5, 2, 7],
			maxBox: [6, 8, 4, 9],
			bitsPerAxis: 4,
		});
		const expected = points.filter(({ coords4d }) => coords4d.every((c, i) => c >= [3, 5, 2, 7][i] && c <= [6, 8, 4, 9][i])).map(({ id }) => id);
		expect(exact.coverMode).toBe('ENUMERATED');
		expect(exact.exactFilteredIds).toEqual(expected);
		expect(exact.intervals.length).toBeGreaterThan(1);

		const fallback = filterTopology4dHilbertRangeV1({
			candidates: points.slice(0, 2), minBox: [0, 0, 0, 0], maxBox: [15, 15, 15, 15], bitsPerAxis: 4,
		});
		expect(fallback.coverMode).toBe('FULL_KEYSPACE_FALLBACK');
		expect(fallback.exactFilteredIds).toEqual(['p0', 'p1']);
	});

	it('caps caller work without dropping exact matches from the admitted candidate set', () => {
		const candidates = [
			{ id: 'inside', sha256Identity: 'sha256:' + 'a'.repeat(64), coords4d: [1, 1, 1, 1] as const },
			{ id: 'outside', sha256Identity: 'sha256:' + 'b'.repeat(64), coords4d: [3, 3, 3, 3] as const },
		];
		const args = { candidates, minBox: [0, 0, 0, 0] as const, maxBox: [1, 1, 1, 1] as const };
		const bounded = filterTopology4dHilbertRangeV1({
			...args, limits: { maxCandidateRows: 2, maxEnumeratedCells: 1, maxIntervals: 1 },
		});
		expect(bounded.coverMode).toBe('FULL_KEYSPACE_FALLBACK');
		expect(bounded.exactFilteredIds).toEqual(['inside']);
		expect(() => filterTopology4dHilbertRangeV1({ ...args, limits: { maxCandidateRows: 1 } }))
			.toThrow('HILBERT_CANDIDATE_BUDGET_EXCEEDED');
		expect(() => filterTopology4dHilbertRangeV1({ ...args, limits: { maxIntervals: Infinity } }))
			.toThrow('HILBERT_RANGE_LIMITS_INVALID');
	});

	it('rejects malformed identity and inverted or out-of-domain boxes', () => {
		const candidate = { id: 'x', sha256Identity: 'not-a-digest', coords4d: [1, 1, 1, 1] as const };
		expect(() => filterTopology4dHilbertRangeV1({ candidates: [candidate], minBox: [0, 0, 0, 0], maxBox: [2, 2, 2, 2], bitsPerAxis: 4 })).toThrow('HILBERT_CANDIDATE_IDENTITY_INVALID');
		expect(() => filterTopology4dHilbertRangeV1({ candidates: [], minBox: [2, 0, 0, 0], maxBox: [1, 1, 1, 1], bitsPerAxis: 4 })).toThrow('HILBERT_RANGE_BOUNDS_INVALID');
		expect(() => filterTopology4dHilbertRangeV1({ candidates: [], minBox: [0, 0, 0, 0], maxBox: [16, 1, 1, 1], bitsPerAxis: 4 })).toThrow('HILBERT_RANGE_BOUNDS_INVALID');
	});
});
