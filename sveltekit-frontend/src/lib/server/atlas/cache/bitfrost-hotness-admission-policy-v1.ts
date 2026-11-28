/**
 * Revision-aware FeatureHotness + BitFrost Cache Admission Policy (v1).
 *
 * Recommends LOAD / RETAIN / EVICT / REPLACE actions to the existing
 * `bitfrost-token-fsm-v1.ts` 5-state FSM without overriding its legal transitions
 * or request-scoped leases.
 */
import type { BitFrostTokenStateV1 } from './bitfrost-token-fsm-v1.js';

export type FeatureCategoryNibbleV1 =
	| 0 // semantic_768 / eg2_768
	| 1 // mrl_128 / turbo8
	| 2 // ast_cst
	| 3 // graph_topology
	| 4 // domain_classifier
	| 5; // centroid

export interface FeatureHotnessV1 {
	featureLabel: string;
	featureId: string;
	workspaceRevision: string;
	representationId: string;
	queryCount: number;
	selectedCount: number;
	verifiedUseCount: number;
	cacheHitCount: number;
	relevanceEma: number;
	latencyEmaMs: number;
	lastAccessAt: number;
	tensorBytes: number;
	tokenCount: number;
	currentState: BitFrostTokenStateV1;
	activeLeases: number;
	revisionAuthorized: boolean;
}

export type SwapRecommendationActionV1 = 'LOAD' | 'RETAIN' | 'EVICT' | 'SKIP_UNAUTHORIZED';

export interface SwapRecommendationV1 {
	featureLabel: string;
	featureId: string;
	workspaceRevision: string;
	representationId: string;
	action: SwapRecommendationActionV1;
	admissionScore: number;
	controlByte: number;
	reason: string;
	canonicalAuthority: false;
}

const STATE_CODE_MAP: Record<BitFrostTokenStateV1, number> = {
	UNLOADED: 0,
	ADMITTED: 1,
	RESIDENT: 2,
	EVICTING: 3,
	PURGED: 4,
};

/** Pack 4-bit cache state (low nibble) + 4-bit feature category (high nibble) into 1 byte. */
export function packControlByteV1(state: BitFrostTokenStateV1, category: FeatureCategoryNibbleV1): number {
	const lo = STATE_CODE_MAP[state] & 0x0f;
	const hi = category & 0x0f;
	return lo | (hi << 4);
}

export function unpackControlByteV1(byte: number): { stateCode: number; categoryCode: number } {
	return { stateCode: byte & 0x0f, categoryCode: (byte >> 4) & 0x0f };
}

/** R_t = alpha * r_t + (1 - alpha) * R_{t-1}, default alpha = 0.1. */
export function updateRelevanceEmaV1(prevEma: number, verifiedSignal: number, alpha = 0.1): number {
	const clampedAlpha = Math.max(0, Math.min(1, alpha));
	const clampedSignal = Math.max(0, Math.min(1, verifiedSignal));
	const clampedPrev = Math.max(0, Math.min(1, prevEma));
	return clampedAlpha * clampedSignal + (1 - clampedAlpha) * clampedPrev;
}

export function computeAdmissionScoreV1(
	hotness: FeatureHotnessV1,
	nowMs: number,
	maxQueryCount = 100,
): number {
	if (!hotness.revisionAuthorized) return 0;
	const freq = Math.min(1, Math.max(0, hotness.queryCount / Math.max(1, maxQueryCount))) * 100;
	const rel = Math.min(1, Math.max(0, hotness.relevanceEma)) * 100;
	const ageSec = Math.max(0, (nowMs - hotness.lastAccessAt) / 1000);
	const recency = Math.exp(-ageSec / 300) * 100;
	const costSaved = Math.min(1, Math.max(0, hotness.latencyEmaMs / 50)) * 100;
	return Number((0.25 * freq + 0.40 * rel + 0.20 * recency + 0.15 * costSaved).toFixed(2));
}

export function recommendBitFrostSwapPolicyV1(
	features: readonly FeatureHotnessV1[],
	nowMs: number,
	category: FeatureCategoryNibbleV1 = 0,
	hotThreshold = 60,
): SwapRecommendationV1[] {
	const maxQueryCount = Math.max(1, ...features.map((f) => f.queryCount));
	return features.map((f) => {
		const admissionScore = computeAdmissionScoreV1(f, nowMs, maxQueryCount);
		const controlByte = packControlByteV1(f.currentState, category);

		if (!f.revisionAuthorized) {
			return {
				featureLabel: f.featureLabel,
				featureId: f.featureId,
				workspaceRevision: f.workspaceRevision,
				representationId: f.representationId,
				action: 'SKIP_UNAUTHORIZED',
				admissionScore: 0,
				controlByte,
				reason: 'REVISION_OR_GRANT_NOT_VERIFIED',
				canonicalAuthority: false,
			};
		}

		let action: SwapRecommendationActionV1 = 'RETAIN';
		let reason = 'BELOW_EVICTION_PRESSURE';
		if (f.currentState === 'UNLOADED' || f.currentState === 'ADMITTED' || f.currentState === 'PURGED') {
			action = admissionScore >= hotThreshold ? 'LOAD' : 'RETAIN';
			reason = action === 'LOAD' ? 'HOT_ADMISSION_CANDIDATE' : 'REMAIN_COLD_OR_WARM';
		} else if (f.currentState === 'RESIDENT') {
			if (admissionScore < hotThreshold * 0.5 && f.activeLeases === 0) {
				action = 'EVICT';
				reason = 'COLD_IDLE_NO_ACTIVE_LEASES';
			} else {
				action = 'RETAIN';
				reason = f.activeLeases > 0 ? 'ACTIVE_LEASE_HELD' : 'HOT_RESIDENT_SCORE_OK';
			}
		}

		return {
			featureLabel: f.featureLabel,
			featureId: f.featureId,
			workspaceRevision: f.workspaceRevision,
			representationId: f.representationId,
			action,
			admissionScore,
			controlByte,
			reason,
			canonicalAuthority: false,
		};
	});
}
