// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { precheckApplyApprovedRankingWeightsV1 } from './ranking-weight-admission-v1.js';

const H1 = `sha256:${'a'.repeat(64)}`;
const H2 = `sha256:${'b'.repeat(64)}`;
const H3 = `sha256:${'c'.repeat(64)}`;

const validReq = {
	approvedTournamentReceiptId: 'tour-receipt-1',
	candidateWeightSetHash: H2,
	baselineWeightSetHash: H1,
	expectedActiveRevision: 3,
	evaluationDatasetRevision: H3,
	featureAbiRevision: '13d-v1',
	authorizedApprover: 'operator:1',
	idempotencyKey: 'idem-weight-0001',
	auditReceiptId: 'audit-0001',
	weights: { ace: 1.0, rag: 1.05, kag: 0.95, dag: 1.0, codebase: 1.0 },
};

describe('FB-04 ranking-weight-admission-v1', () => {
	it('fails closed by default with WEIGHT_ADMISSION_MUTATION_DISABLED', () => {
		const res = precheckApplyApprovedRankingWeightsV1(validReq, {
			revision: 3,
			weightSetHash: H1,
		});
		expect(res.ok).toBe(false);
		expect(res.reason).toBe('WEIGHT_ADMISSION_MUTATION_DISABLED');
		expect(res.liveWeightMutations).toBe(false);
	});

	it('rejects stale expectedActiveRevision and baseline hash mismatches', () => {
		expect(
			precheckApplyApprovedRankingWeightsV1(validReq, { revision: 4, weightSetHash: H1 }).reason
		).toBe('ACTIVE_REVISION_CONFLICT');
		expect(
			precheckApplyApprovedRankingWeightsV1(validReq, { revision: 3, weightSetHash: H3 }).reason
		).toBe('BASELINE_HASH_MISMATCH');
	});

	it('rejects out-of-range weights or extra keys strictly', () => {
		const bad = { ...validReq, weights: { ...validReq.weights, ace: 3.5 } };
		expect(
			precheckApplyApprovedRankingWeightsV1(bad, { revision: 3, weightSetHash: H1 }).reason
		).toBe('INVALID_REQUEST');
		const extra = { ...validReq, bypass: true };
		expect(
			precheckApplyApprovedRankingWeightsV1(extra, { revision: 3, weightSetHash: H1 }).reason
		).toBe('INVALID_REQUEST');
	});
});
