import { describe, expect, it } from 'vitest';
import {
	computeAdmissionScoreV1,
	packControlByteV1,
	recommendBitFrostSwapPolicyV1,
	unpackControlByteV1,
	updateRelevanceEmaV1,
	type FeatureHotnessV1,
} from './bitfrost-hotness-admission-policy-v1';

describe('bitfrost-hotness-admission-policy-v1', () => {
	it('updates relevance EMA with alpha=0.1 and packs/unpacks control nibbles', () => {
		expect(updateRelevanceEmaV1(0.5, 1.0, 0.1)).toBeCloseTo(0.55, 6);
		const b = packControlByteV1('RESIDENT', 3);
		expect(unpackControlByteV1(b)).toEqual({ stateCode: 2, categoryCode: 3 });
	});

	it('recommends LOAD, RETAIN, EVICT, and SKIP_UNAUTHORIZED without overriding active leases', () => {
		const now = 1_700_000_000_000;
		const base: Omit<FeatureHotnessV1, 'featureLabel' | 'currentState' | 'activeLeases' | 'revisionAuthorized' | 'queryCount' | 'relevanceEma'> = {
			featureId: 'f1',
			workspaceRevision: 'sha256:' + 'a'.repeat(64),
			representationId: 'eg2_768',
			selectedCount: 10,
			verifiedUseCount: 8,
			cacheHitCount: 5,
			latencyEmaMs: 30,
			lastAccessAt: now - 5_000,
			tensorBytes: 3072,
			tokenCount: 128,
		};

		const recs = recommendBitFrostSwapPolicyV1(
			[
				{ ...base, featureLabel: 'hot_admitted', currentState: 'ADMITTED', activeLeases: 0, revisionAuthorized: true, queryCount: 80, relevanceEma: 0.9 },
				{ ...base, featureLabel: 'cold_resident_idle', currentState: 'RESIDENT', activeLeases: 0, revisionAuthorized: true, queryCount: 1, relevanceEma: 0.05, lastAccessAt: now - 3_600_000, latencyEmaMs: 1 },
				{ ...base, featureLabel: 'cold_resident_leased', currentState: 'RESIDENT', activeLeases: 2, revisionAuthorized: true, queryCount: 1, relevanceEma: 0.05, lastAccessAt: now - 3_600_000, latencyEmaMs: 1 },
				{ ...base, featureLabel: 'unauth', currentState: 'UNLOADED', activeLeases: 0, revisionAuthorized: false, queryCount: 99, relevanceEma: 0.99 },
			],
			now,
		);

		expect(computeAdmissionScoreV1({ ...base, featureLabel: 'x', currentState: 'ADMITTED', activeLeases: 0, revisionAuthorized: true, queryCount: 80, relevanceEma: 0.9 }, now, 80)).toBeGreaterThan(60);
		expect(recs.map((r) => [r.featureLabel, r.action])).toEqual([
			['hot_admitted', 'LOAD'],
			['cold_resident_idle', 'EVICT'],
			['cold_resident_leased', 'RETAIN'],
			['unauth', 'SKIP_UNAUTHORIZED'],
		]);
	});
});
