import { describe, expect, it } from 'vitest';
import {
	computeFourLaneRrfV1,
	getP0MetadataAdmissionChecklistV1,
} from './four-lane-weight-renormalizer-v1.js';

const SAMPLE_CANDIDATES = [
	{ sourceRef: 'a.ts', rankBm25: 1, rankBm42: 4, rankEg2: 2, rankAstVec: 2 },
	{ sourceRef: 'b.ts', rankBm25: 2, rankBm42: 1, rankEg2: 1, rankAstVec: 1 },
];

describe('four-lane-weight-renormalizer-v1', () => {
	it('covers all 16 four-lane availability combinations (0.5/0.5/1.0/1.0)', () => {
		for (let mask = 0; mask < 16; mask += 1) {
			const bm25Admitted = Boolean(mask & 1);
			const bm42Admitted = Boolean(mask & 2);
			const eg2Admitted = Boolean(mask & 4);
			const astVecAdmitted = Boolean(mask & 8);

			const res = computeFourLaneRrfV1(SAMPLE_CANDIDATES, {
				bm25Admitted,
				bm42Admitted,
				eg2Admitted,
				astVecAdmitted,
				graphSnapshotAdmitted: false,
				oboTaxonomyAdmitted: false,
			});

			expect(res.graphAddedRetrievalVote).toBe(false);
			expect(res.canonicalAuthority).toBe(false);
			expect(res.writesPerformed).toBe(false);
			expect(res.degradedSignals).toContain('graph_snapshot');
			expect(res.degradedSignals).toContain('obo_taxonomy');

			if (mask === 0) {
				expect(res.status).toBe('BLOCKED_NO_QUALIFIED_LANES');
				expect(res.activeLaneCount).toBe(0);
				expect(res.rankedCandidates).toEqual([]);
			} else {
				expect(res.status).toBe('QUALIFIED');
				const wSum = Object.values(res.effectiveWeights).reduce((s, w) => s + w, 0);
				expect(Math.abs(wSum - 1.0)).toBeLessThan(1e-4);
				const shareSum = res.rankedCandidates.reduce(
					(s, c) => s + c.recommendationSharePct,
					0,
				);
				expect(Math.abs(shareSum - 100.0)).toBeLessThanOrEqual(0.2);
			}
		}
	});

	it('matches exact 33.3% BM25 / 66.7% AST split when BM42 and EG2 are excluded, unaffected by downstream gates', () => {
		const res = computeFourLaneRrfV1(SAMPLE_CANDIDATES, {
			bm25Admitted: true,
			bm42Admitted: false,
			eg2Admitted: false,
			astVecAdmitted: true,
			graphSnapshotAdmitted: false,
			oboTaxonomyAdmitted: false,
		});

		expect(res.activeLaneCount).toBe(2);
		expect(res.activeRawVoteSum).toBe(1.5);
		expect(res.effectiveWeights.bm25).toBeCloseTo(1 / 3, 5);
		expect(res.effectiveWeights.ast_vec).toBeCloseTo(2 / 3, 5);
		expect(res.effectiveWeights.bm42).toBe(0);
		expect(res.effectiveWeights.eg2).toBe(0);

		// Enabling downstream enrichment gates must NEVER change SearchRuntime RRF percentages
		const withDownstream = computeFourLaneRrfV1(SAMPLE_CANDIDATES, {
			bm25Admitted: true,
			bm42Admitted: false,
			eg2Admitted: false,
			astVecAdmitted: true,
			graphSnapshotAdmitted: true,
			oboTaxonomyAdmitted: true,
		});
		expect(withDownstream.effectiveWeights).toEqual(res.effectiveWeights);
		expect(withDownstream.rankedCandidates).toEqual(res.rankedCandidates);
	});

	it('rejects duplicate candidates and malformed ranks fail-closed', () => {
		const dup = computeFourLaneRrfV1(
			[
				{ sourceRef: 'a.ts', rankBm25: 1 },
				{ sourceRef: 'a.ts', rankBm25: 2 },
			],
			{ bm25Admitted: true, bm42Admitted: false, eg2Admitted: false, astVecAdmitted: false },
		);
		expect(dup.status).toBe('BLOCKED_INVALID_INPUT');
		expect(dup.error).toBe('DUPLICATE_CANDIDATE:a.ts');

		const badRank = computeFourLaneRrfV1(
			[{ sourceRef: 'a.ts', rankBm25: 0 }],
			{ bm25Admitted: true, bm42Admitted: false, eg2Admitted: false, astVecAdmitted: false },
		);
		expect(badRank.status).toBe('BLOCKED_INVALID_INPUT');
		expect(badRank.error).toBe('MALFORMED_RANK:0');
	});

	it('rejects invalid RRF and Top-K parameters', () => {
		const invalid = computeFourLaneRrfV1(SAMPLE_CANDIDATES, {
			bm25Admitted: true, bm42Admitted: false, eg2Admitted: false, astVecAdmitted: false,
		}, { rrfK: -1, topK: 4 });
		expect(invalid.status).toBe('BLOCKED_INVALID_INPUT');
		expect(invalid.error).toBe('INVALID_RRF_OPTIONS');
	});

	it('reports exact P0 gate checklist statuses', () => {
		const gated = getP0MetadataAdmissionChecklistV1({
			grantDdlApplied: false,
			snapshotAdmitted: false,
			doctabGap02WritersVerified: false,
			kmeansCohortBuilderVerified: false,
		});
		expect(gated.map((s) => `${s.id}:${s.status}`)).toEqual([
			'P0-1:WIRED',
			'P0-2:GATED',
			'P0-3:GATED',
			'P0-4:WIRED',
		]);
	});
});
