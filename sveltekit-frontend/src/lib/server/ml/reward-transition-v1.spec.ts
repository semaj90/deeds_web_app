// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
	buildRewardObservationV1,
	computeRewardDeltaV1,
	voteValueV1,
} from './reward-transition-v1.js';

describe('FB-01 reward-transition-v1', () => {
	it('maps vote states to {-1, 0, +1}', () => {
		expect(voteValueV1('up')).toBe(1);
		expect(voteValueV1('down')).toBe(-1);
		expect(voteValueV1(null)).toBe(0);
	});

	it('computes exact state-change deltas across all 8 transitions', () => {
		expect(computeRewardDeltaV1(null, 'up')).toBe(1);
		expect(computeRewardDeltaV1(null, 'down')).toBe(-1);
		expect(computeRewardDeltaV1('up', 'down')).toBe(-2);
		expect(computeRewardDeltaV1('down', 'up')).toBe(2);
		expect(computeRewardDeltaV1('up', null)).toBe(-1);
		expect(computeRewardDeltaV1('down', null)).toBe(1);
		expect(computeRewardDeltaV1('up', 'up')).toBe(0);
		expect(computeRewardDeltaV1('down', 'down')).toBe(0);
	});

	it('always stamps OBSERVATION_ONLY and NOT_ADMITTED on RewardObservationV1', () => {
		const obs = buildRewardObservationV1({
			eventId: 'evt-1',
			idempotencyKey: 'idem-1',
			queryHash: 'qh-1',
			queryHashVersion: 'v1',
			queryText: '',
			userRef: 'user:1',
			responseId: 'resp-1',
			selectedChunkIds: ['c1'],
			pipeline: 'rag',
			previousRating: 'up',
			currentRating: 'down',
			observedAt: '2026-12-26T20:00:00Z',
			workspaceRevision: 'sha256:' + '0'.repeat(64),
			representationRevision: 'semantic_768',
		});
		expect(obs.schemaVersion).toBe(1);
		expect(obs.rewardDelta).toBe(-2);
		expect(obs.trainingAdmission).toBe('NOT_ADMITTED');
		expect(obs.authority).toBe('OBSERVATION_ONLY');
	});
});
