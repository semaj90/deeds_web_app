/**
 * CASE-REASONING-01 — offense-element matrix (pure, no I/O).
 *
 * Elements come only from a supplied, revision-pinned OffenseRuleV1. This module never
 * generates law or picks a mental-state level from model memory. The Model Penal Code
 * culpability levels are a teaching framework, so they are accepted only for
 * SYNTHETIC_FICTIONAL rules. A real rule must quote statutory or jury-instruction text.
 *
 * Each element gets its own proof status. There is no aggregate score.
 */
import { z } from 'zod';
import {
	CASE_REASONING_NOTICE_V1,
	MENTAL_STATE_KINDS,
	type CharacterTheoryV1,
	type ObservationRegistryEntryV1,
} from './character-theory-v1.js';

const sha256 = z.string().regex(/^sha256:[a-f0-9]{64}$/);
const id = z.string().min(1).max(120);

export const ElementTypeV1 = z.enum(['CONDUCT', 'CIRCUMSTANCE', 'RESULT', 'MENTAL_STATE', 'DEFENSE_EXCEPTION']);
export const MPC_TEACHING_LEVELS = ['PURPOSEFUL', 'KNOWING', 'RECKLESS', 'CRIMINALLY_NEGLIGENT'] as const;

export const MentalStateRequirementV1 = z.discriminatedUnion('framework', [
	z.object({
		framework: z.enum(['STATUTORY_TEXT', 'JURY_INSTRUCTION']),
		quotedText: z.string().min(1).max(600),
		sourceSpan: z.string().min(1).max(200),
	}).strict(),
	z.object({
		framework: z.literal('MPC_TEACHING_FRAMEWORK'),
		level: z.enum(MPC_TEACHING_LEVELS),
	}).strict(),
]);

export const OffenseElementV1 = z.object({
	elementId: id,
	elementType: ElementTypeV1,
	description: z.string().min(1).max(400),
	mentalState: MentalStateRequirementV1.nullable(),
}).strict();

export const OffenseRuleV1Schema = z.object({
	schema: z.literal('atlas.offense-rule.v1'),
	jurisdictionId: id,
	offenseCitation: z.string().min(1).max(300),
	ruleRevision: sha256,
	authorityStatus: z.enum(['ADMITTED_AUTHORITY', 'SYNTHETIC_FICTIONAL']),
	sourceSpan: z.string().min(1).max(200),
	elements: z.array(OffenseElementV1).min(1).max(32),
}).strict().superRefine((rule, ctx) => {
	const ids = new Set<string>();
	rule.elements.forEach((element, index) => {
		if (ids.has(element.elementId)) ctx.addIssue({ code: 'custom', message: 'Duplicate element ID', path: ['elements', index, 'elementId'] });
		ids.add(element.elementId);
		if (element.elementType === 'MENTAL_STATE' && element.mentalState === null) {
			ctx.addIssue({ code: 'custom', message: 'A mental-state element must state its requirement', path: ['elements', index, 'mentalState'] });
		}
		if (element.mentalState?.framework === 'MPC_TEACHING_FRAMEWORK' && rule.authorityStatus !== 'SYNTHETIC_FICTIONAL') {
			ctx.addIssue({ code: 'custom', message: 'MPC teaching levels are not a substitute for the applicable statute or instruction', path: ['elements', index, 'mentalState'] });
		}
	});
});
export type OffenseRuleV1 = z.infer<typeof OffenseRuleV1Schema>;

export type ProofStatusV1 = 'SUPPORTED' | 'DISPUTED' | 'UNKNOWN' | 'CONTRADICTED';

export type ElementRowV1 = {
	elementId: string;
	elementType: z.infer<typeof ElementTypeV1>;
	description: string;
	mentalState: z.infer<typeof MentalStateRequirementV1> | null;
	hypothesisIds: string[];
	supportingObservationIds: string[];
	contradictingObservationIds: string[];
	missingEvidence: string[];
	proofStatus: ProofStatusV1;
	statusReason: string;
};

export type ElementMatrixV1 =
	| {
		ok: true;
		schema: 'atlas.offense-element-matrix.v1';
		jurisdictionId: string;
		offenseCitation: string;
		ruleRevision: string;
		authorityStatus: OffenseRuleV1['authorityStatus'];
		rows: ElementRowV1[];
		unresolvedElementIds: string[];
		notice: typeof CASE_REASONING_NOTICE_V1;
	}
	| { ok: false; reason: string };

const VISUAL_ONLY = new Set(['VISUAL_MOTION', 'VISUAL_APPEARANCE']);
const uniqSorted = (values: Iterable<string>) => [...new Set(values)].sort();

/**
 * Build the element matrix for an already-validated theory. Fails closed when the rule
 * does not match the theory's pinned jurisdiction, citation and revision, when a
 * synthetic rule meets a real case (or vice versa), or when the theory names elements
 * the rule does not define.
 */
export function buildElementMatrixV1(
	ruleInput: unknown,
	theory: CharacterTheoryV1,
	registry: readonly ObservationRegistryEntryV1[],
): ElementMatrixV1 {
	const parsed = OffenseRuleV1Schema.safeParse(ruleInput);
	if (!parsed.success) return { ok: false, reason: `RULE_INVALID: ${parsed.error.issues[0]?.message ?? 'unknown'}` };
	const rule = parsed.data;
	const legal = theory.legalAssessment;

	if (legal.jurisdictionId !== rule.jurisdictionId || legal.offenseCitation !== rule.offenseCitation || legal.legalRuleRevision !== rule.ruleRevision) {
		return { ok: false, reason: 'RULE_THEORY_MISMATCH: jurisdiction, citation and rule revision must match exactly' };
	}
	const synthetic = theory.scenarioMode === 'SYNTHETIC_STORY';
	if (synthetic !== (rule.authorityStatus === 'SYNTHETIC_FICTIONAL')) {
		return { ok: false, reason: 'RULE_SCENARIO_MISMATCH: synthetic rules apply only to synthetic stories' };
	}
	const ruleElementIds = new Set(rule.elements.map((element) => element.elementId));
	const unknown = [
		...legal.requiredElements,
		...theory.hypotheses.flatMap((hypothesis) => hypothesis.bearsOnElementIds),
	].filter((elementId) => !ruleElementIds.has(elementId));
	if (unknown.length) return { ok: false, reason: `UNKNOWN_ELEMENT: ${uniqSorted(unknown).join(', ')}` };

	const modality = new Map(registry.map((entry) => [entry.observationId, entry.modality]));
	const rows: ElementRowV1[] = rule.elements.map((element) => {
		const linked = theory.hypotheses.filter(
			(hypothesis) => hypothesis.reviewStatus !== 'REJECTED' && hypothesis.bearsOnElementIds.includes(element.elementId),
		);
		const supporting = uniqSorted(linked.flatMap((hypothesis) => hypothesis.supportingObservationIds));
		const contradicting = uniqSorted(linked.flatMap((hypothesis) => hypothesis.contradictingObservationIds));
		const missingEvidence = uniqSorted(linked.flatMap((hypothesis) => hypothesis.missingEvidence));
		const anyReviewedSupport = linked.some((h) => h.reviewStatus === 'REVIEWED' && h.supportingObservationIds.length > 0);

		let proofStatus: ProofStatusV1;
		let statusReason: string;
		if (linked.length === 0) {
			proofStatus = 'UNKNOWN';
			statusReason = 'No hypothesis bears on this element';
		} else if (supporting.length && contradicting.length) {
			proofStatus = 'DISPUTED';
			statusReason = 'Supporting and contradicting observations both exist';
		} else if (contradicting.length) {
			proofStatus = 'CONTRADICTED';
			statusReason = 'Only contradicting observations are linked';
		} else if (!anyReviewedSupport) {
			proofStatus = 'UNKNOWN';
			statusReason = 'Support is unreviewed';
		} else if (
			element.elementType === 'MENTAL_STATE'
			&& (supporting.every((obs) => VISUAL_ONLY.has(modality.get(obs) ?? 'VISUAL_MOTION'))
				|| !linked.some((h) => MENTAL_STATE_KINDS.has(h.kind)))
		) {
			proofStatus = 'UNKNOWN';
			statusReason = 'A mental state needs a knowledge, motive or intent hypothesis with non-visual support';
		} else {
			proofStatus = 'SUPPORTED';
			statusReason = 'Reviewed supporting observations, none contradicting';
		}

		return {
			elementId: element.elementId,
			elementType: element.elementType,
			description: element.description,
			mentalState: element.mentalState,
			hypothesisIds: linked.map((hypothesis) => hypothesis.id).sort(),
			supportingObservationIds: supporting,
			contradictingObservationIds: contradicting,
			missingEvidence,
			proofStatus,
			statusReason,
		};
	});

	return {
		ok: true,
		schema: 'atlas.offense-element-matrix.v1',
		jurisdictionId: rule.jurisdictionId,
		offenseCitation: rule.offenseCitation,
		ruleRevision: rule.ruleRevision,
		authorityStatus: rule.authorityStatus,
		rows,
		unresolvedElementIds: rows.filter((row) => row.proofStatus !== 'SUPPORTED').map((row) => row.elementId),
		notice: CASE_REASONING_NOTICE_V1,
	};
}
