/**
 * Pure vote-state transition and RewardObservationV1 contract (FB-01).
 * Separates current vote state from historical transitions so repeated vote
 * changes cannot inflate independent preference counts.
 *
 * Strictly OBSERVATION_ONLY / NOT_ADMITTED: never mutates live ranking weights
 * and never qualifies examples for QLoRA training.
 */

export type VoteRating = 'up' | 'down' | null;

export interface RewardObservationV1 {
	schemaVersion: 1;
	eventId: string;
	idempotencyKey: string;
	queryHash: string;
	queryHashVersion: string;
	queryText: string;
	userRef: string;
	responseId: string;
	selectedChunkIds: string[];
	pipeline: string;
	previousRating: VoteRating;
	currentRating: VoteRating;
	rewardDelta: number;
	observedAt: string;
	workspaceRevision: string;
	representationRevision: string;
	trainingAdmission: 'NOT_ADMITTED';
	authority: 'OBSERVATION_ONLY';
}

export function voteValueV1(rating: VoteRating): -1 | 0 | 1 {
	if (rating === 'up') return 1;
	if (rating === 'down') return -1;
	return 0;
}

export function computeRewardDeltaV1(previousRating: VoteRating, currentRating: VoteRating): number {
	return voteValueV1(currentRating) - voteValueV1(previousRating);
}

export function buildRewardObservationV1(
	input: Omit<RewardObservationV1, 'schemaVersion' | 'rewardDelta' | 'trainingAdmission' | 'authority'>
): RewardObservationV1 {
	return {
		...input,
		schemaVersion: 1,
		rewardDelta: computeRewardDeltaV1(input.previousRating, input.currentRating),
		trainingAdmission: 'NOT_ADMITTED',
		authority: 'OBSERVATION_ONLY',
	};
}
