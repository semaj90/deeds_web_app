/**
 * CASE-REASONING-01 — next-best-inquiry recommender (pure, deterministic, proposal only).
 *
 * Ranks authorized investigative ACTIONS by how many unresolved competing hypotheses they
 * could discriminate, discounted by cost and privacy impact. It never ranks people and
 * never estimates guilt. Search value is not a likelihood of anything.
 *
 * Layer gate: while any OBSERVATION_INTERPRETATION hypothesis is unresolved (for example,
 * "figure moved" vs "camera moved"), inquiries that target motive, knowledge or intent are
 * deferred. Settle what was observed before asking why.
 */
import { z } from 'zod';
import { CASE_REASONING_NOTICE_V1, MENTAL_STATE_KINDS, type CharacterTheoryV1 } from './character-theory-v1.js';

const id = z.string().min(1).max(120);

export const InquiryCandidateV1 = z.object({
	inquiryId: id,
	description: z.string().min(1).max(400),
	/** Hypotheses whose status this inquiry could change. */
	discriminatesHypothesisIds: z.array(id).min(1).max(32),
	/** Normalized effort, 0 (trivial) to 1 (very expensive). */
	cost: z.number().min(0).max(1),
	privacyImpact: z.enum(['LOW', 'MEDIUM', 'HIGH']),
	requiresHumanApproval: z.boolean(),
}).strict();
export type InquiryCandidateV1 = z.infer<typeof InquiryCandidateV1>;

export const PRIVACY_PENALTY_V1 = { LOW: 0, MEDIUM: 0.25, HIGH: 0.5 } as const;
const UNRESOLVED = new Set(['UNREVIEWED', 'DISPUTED']);

export type RankedInquiryV1 = InquiryCandidateV1 & {
	unresolvedDiscriminated: string[];
	score: number;
	rationale: string;
	/** HIGH privacy impact always needs approval, whatever the candidate said. */
	requiresHumanApproval: boolean;
};

export type DeferredInquiryV1 = { inquiryId: string; reason: 'OBSERVATION_LAYER_UNRESOLVED' | 'NOTHING_UNRESOLVED' | 'UNKNOWN_HYPOTHESIS' };

export type InquiryRecommendationV1 = {
	schema: 'atlas.next-best-inquiry.v1';
	status: 'PROPOSAL_ONLY';
	theoryId: string;
	ranked: RankedInquiryV1[];
	deferred: DeferredInquiryV1[];
	observationLayerOpen: boolean;
	notice: typeof CASE_REASONING_NOTICE_V1;
};

const round = (value: number) => Math.round(value * 1e6) / 1e6;

export function recommendNextInquiryV1(theory: CharacterTheoryV1, candidatesInput: unknown): InquiryRecommendationV1 {
	const candidates = z.array(InquiryCandidateV1).max(64).parse(candidatesInput);
	const byId = new Map(theory.hypotheses.map((hypothesis) => [hypothesis.id, hypothesis]));
	const observationLayerOpen = theory.hypotheses.some(
		(hypothesis) => hypothesis.kind === 'OBSERVATION_INTERPRETATION' && UNRESOLVED.has(hypothesis.reviewStatus),
	);

	const ranked: RankedInquiryV1[] = [];
	const deferred: DeferredInquiryV1[] = [];

	for (const candidate of candidates) {
		const targets = candidate.discriminatesHypothesisIds.map((hypothesisId) => byId.get(hypothesisId));
		if (targets.some((target) => target === undefined)) {
			deferred.push({ inquiryId: candidate.inquiryId, reason: 'UNKNOWN_HYPOTHESIS' });
			continue;
		}
		const known = targets.filter((target): target is NonNullable<typeof target> => target !== undefined);
		if (observationLayerOpen && known.some((target) => MENTAL_STATE_KINDS.has(target.kind))) {
			deferred.push({ inquiryId: candidate.inquiryId, reason: 'OBSERVATION_LAYER_UNRESOLVED' });
			continue;
		}
		const unresolved = known.filter((target) => UNRESOLVED.has(target.reviewStatus)).map((target) => target.id).sort();
		if (unresolved.length === 0) {
			deferred.push({ inquiryId: candidate.inquiryId, reason: 'NOTHING_UNRESOLVED' });
			continue;
		}
		const score = round(unresolved.length / (1 + candidate.cost) - PRIVACY_PENALTY_V1[candidate.privacyImpact]);
		ranked.push({
			...candidate,
			requiresHumanApproval: candidate.requiresHumanApproval || candidate.privacyImpact === 'HIGH',
			unresolvedDiscriminated: unresolved,
			score,
			rationale: `Could change ${unresolved.length} unresolved hypothesis(es): ${unresolved.join(', ')}; cost ${candidate.cost}, privacy ${candidate.privacyImpact}.`,
		});
	}

	ranked.sort((a, b) => b.score - a.score || a.inquiryId.localeCompare(b.inquiryId));
	deferred.sort((a, b) => a.inquiryId.localeCompare(b.inquiryId));

	return {
		schema: 'atlas.next-best-inquiry.v1',
		status: 'PROPOSAL_ONLY',
		theoryId: theory.theoryId,
		ranked,
		deferred,
		observationLayerOpen,
		notice: CASE_REASONING_NOTICE_V1,
	};
}
