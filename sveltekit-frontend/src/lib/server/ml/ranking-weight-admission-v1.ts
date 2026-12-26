import { z } from 'zod';

/**
 * Approved Ranking Weight Admission RPC contract (FB-04).
 * Separates observation (`OBSERVATION_ONLY`) from production weight mutation.
 * Live mutation stays FAIL-CLOSED (`WEIGHT_ADMISSION_MUTATION_DISABLED`) until
 * compare-and-swap admission gates and offline tournament receipts are satisfied.
 */

const sha256Schema = z.string().regex(/^sha256:[a-f0-9]{64}$/);

export const WEIGHTED_PIPELINE_IDS_V1 = ['ace', 'rag', 'kag', 'dag', 'codebase'] as const;
export const PipelineWeightMapSchemaV1 = z.object({
	ace: z.number().finite().min(0.5).max(2.0),
	rag: z.number().finite().min(0.5).max(2.0),
	kag: z.number().finite().min(0.5).max(2.0),
	dag: z.number().finite().min(0.5).max(2.0),
	codebase: z.number().finite().min(0.5).max(2.0),
}).strict();

export const ApplyApprovedRankingWeightsRequestSchemaV1 = z.object({
	approvedTournamentReceiptId: z.string().min(1).max(160),
	candidateWeightSetHash: sha256Schema,
	baselineWeightSetHash: sha256Schema,
	expectedActiveRevision: z.number().int().min(0),
	evaluationDatasetRevision: sha256Schema,
	featureAbiRevision: z.string().min(1).max(80),
	authorizedApprover: z.string().min(1).max(120),
	idempotencyKey: z.string().min(8).max(160),
	auditReceiptId: z.string().min(1).max(160),
	weights: PipelineWeightMapSchemaV1,
}).strict();

export type ApplyApprovedRankingWeightsRequestV1 = z.infer<
	typeof ApplyApprovedRankingWeightsRequestSchemaV1
>;

export interface WeightAdmissionPrecheckResultV1 {
	ok: boolean;
	reason:
		| 'WEIGHT_ADMISSION_MUTATION_DISABLED'
		| 'INVALID_REQUEST'
		| 'ACTIVE_REVISION_CONFLICT'
		| 'BASELINE_HASH_MISMATCH'
		| 'READY_FOR_CAS';
	liveWeightMutations: false;
	canonicalAuthority: false;
}

/**
 * Pure compare-and-swap precondition check for future `applyApprovedRankingWeights`.
 * Always returns `WEIGHT_ADMISSION_MUTATION_DISABLED` when `mutationEnabled !== true`.
 */
export function precheckApplyApprovedRankingWeightsV1(
	rawRequest: unknown,
	currentActive: { revision: number; weightSetHash: string },
	options: { mutationEnabled?: boolean } = {},
): WeightAdmissionPrecheckResultV1 {
	const parsed = ApplyApprovedRankingWeightsRequestSchemaV1.safeParse(rawRequest);
	if (!parsed.success) {
		return {
			ok: false,
			reason: 'INVALID_REQUEST',
			liveWeightMutations: false,
			canonicalAuthority: false,
		};
	}
	if (parsed.data.expectedActiveRevision !== currentActive.revision) {
		return {
			ok: false,
			reason: 'ACTIVE_REVISION_CONFLICT',
			liveWeightMutations: false,
			canonicalAuthority: false,
		};
	}
	if (parsed.data.baselineWeightSetHash !== currentActive.weightSetHash) {
		return {
			ok: false,
			reason: 'BASELINE_HASH_MISMATCH',
			liveWeightMutations: false,
			canonicalAuthority: false,
		};
	}
	if (options.mutationEnabled !== true) {
		return {
			ok: false,
			reason: 'WEIGHT_ADMISSION_MUTATION_DISABLED',
			liveWeightMutations: false,
			canonicalAuthority: false,
		};
	}
	return {
		ok: true,
		reason: 'READY_FOR_CAS',
		liveWeightMutations: false,
		canonicalAuthority: false,
	};
}
