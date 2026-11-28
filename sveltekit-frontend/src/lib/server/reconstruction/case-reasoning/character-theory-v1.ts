/**
 * CASE-REASONING-01 — evidence-grounded character hypotheses (pure, no I/O).
 *
 * A CharacterTheoryV1 is an analysis record ABOUT a visual actor track. It is not the
 * Three.js actor, not an identity, and not a finding. Hypotheses compete; nothing here
 * produces a guilt score, an intent score, or a diagnosis. The schema is `.strict()`, so
 * keys such as `guiltProbability` or `criminalIntentScore` are rejected outright.
 *
 * Validation is fail-closed against an observation registry supplied by the caller
 * (built from admitted, revision-bound evidence observations). Synthetic and real-case
 * material never mix.
 */
import { z } from 'zod';

export const CASE_REASONING_NOTICE_V1 =
	'Gemma 4 Legal is an AI research and scene-analysis assistant, not a lawyer. Its outputs are not legal advice, factual findings, diagnoses, or determinations of guilt. Qualified professionals must review consequential legal conclusions.' as const;

const sha256 = z.string().regex(/^sha256:[a-f0-9]{64}$/);
const id = z.string().min(1).max(120);

export const ReviewStatusV1 = z.enum(['UNREVIEWED', 'DISPUTED', 'REVIEWED', 'REJECTED']);
export type ReviewStatusV1 = z.infer<typeof ReviewStatusV1>;

/** OBSERVATION_INTERPRETATION is an addition to the proposal: "the figure moved" vs "the camera moved". */
export const HypothesisKindV1 = z.enum([
	'OBSERVATION_INTERPRETATION',
	'MOTIVE',
	'KNOWLEDGE',
	'INTENT',
	'OPPORTUNITY',
	'CAPABILITY',
	'CAUSATION',
	'ALTERNATIVE_EXPLANATION',
]);
export type HypothesisKindV1 = z.infer<typeof HypothesisKindV1>;

export const MENTAL_STATE_KINDS: ReadonlySet<HypothesisKindV1> = new Set(['MOTIVE', 'KNOWLEDGE', 'INTENT']);

export const ObservationModalityV1 = z.enum([
	'VISUAL_MOTION',
	'VISUAL_APPEARANCE',
	'STATEMENT',
	'DOCUMENT',
	'SYSTEM_LOG',
	'PHYSICAL',
]);
export type ObservationModalityV1 = z.infer<typeof ObservationModalityV1>;
const VISUAL_ONLY: ReadonlySet<ObservationModalityV1> = new Set(['VISUAL_MOTION', 'VISUAL_APPEARANCE']);

export const ProvenanceClassV1 = z.enum(['SYNTHETIC_FIXTURE', 'CASE_EVIDENCE']);

export const ObservationRegistryEntryV1 = z
	.object({
		observationId: id,
		evidenceId: z.uuid(),
		sourceRevision: sha256,
		provenanceClass: ProvenanceClassV1,
		modality: ObservationModalityV1,
	})
	.strict();
export type ObservationRegistryEntryV1 = z.infer<typeof ObservationRegistryEntryV1>;

export const HypothesisV1 = z
	.object({
		id,
		proposition: z.string().min(1).max(600),
		kind: HypothesisKindV1,
		supportingObservationIds: z.array(id).max(64),
		contradictingObservationIds: z.array(id).max(64),
		missingEvidence: z.array(z.string().min(1).max(300)).max(32),
		/** Offense element IDs this hypothesis bears on (resolved by the element matrix). */
		bearsOnElementIds: z.array(id).max(16).default([]),
		reviewStatus: ReviewStatusV1,
	})
	.strict();
export type HypothesisV1 = z.infer<typeof HypothesisV1>;

export const ScenarioModeV1 = z.enum(['SYNTHETIC_STORY', 'REAL_CASE_HYPOTHESIS']);

export const CharacterTheoryV1Schema = z
	.object({
		schema: z.literal('atlas.character-theory.v1'),
		theoryId: id,
		/** A visual track is NOT a verified identity. */
		actorTrackId: id,
		linkedPersonId: id.nullable(),
		/** Required when linkedPersonId is set: observations that ground the identity link. */
		identityObservationIds: z.array(id).max(16).default([]),
		scenarioMode: ScenarioModeV1,
		sourceRevision: sha256,
		analysisRevision: id,
		intervalMs: z.tuple([z.number().int().nonnegative(), z.number().int().nonnegative()]),
		hypotheses: z.array(HypothesisV1).min(1).max(48),
		legalAssessment: z
			.object({
				jurisdictionId: id.nullable(),
				offenseCitation: z.string().min(1).max(300).nullable(),
				legalRuleRevision: sha256.nullable(),
				requiredElements: z.array(id).max(32),
				unresolvedElements: z.array(id).max(32),
			})
			.strict(),
		authorId: id,
		reviewerApproved: z.boolean(),
		reviewerId: id.nullable(),
		notice: z.literal(CASE_REASONING_NOTICE_V1),
	})
	.strict();
export type CharacterTheoryV1 = z.infer<typeof CharacterTheoryV1Schema>;

export type TheoryIssueCode =
	| 'SCHEMA_INVALID'
	| 'INTERVAL_INVERTED'
	| 'DUPLICATE_HYPOTHESIS_ID'
	| 'UNKNOWN_OBSERVATION'
	| 'SCENARIO_PROVENANCE_MIXED'
	| 'OBSERVATION_BOTH_SUPPORTS_AND_CONTRADICTS'
	| 'REVIEWED_WITHOUT_SUPPORT'
	| 'MENTAL_STATE_FROM_APPEARANCE_ONLY'
	| 'IDENTITY_LINK_UNGROUNDED'
	| 'LEGAL_ASSESSMENT_INCOMPLETE'
	| 'UNRESOLVED_ELEMENT_NOT_REQUIRED'
	| 'APPROVAL_WITHOUT_REVIEWER'
	| 'SELF_REVIEW';

export type TheoryIssue = {
	code: TheoryIssueCode;
	severity: 'error' | 'warning';
	path: string;
	message: string;
};

export type TheoryValidationResult =
	| { ok: true; theory: CharacterTheoryV1; issues: TheoryIssue[] }
	| { ok: false; theory: null; issues: TheoryIssue[] };

/**
 * Validate a theory against the observation registry. Errors fail closed; warnings are
 * returned for reviewer display (e.g. an unreviewed mental-state hypothesis that only has
 * visual support).
 */
export function validateCharacterTheoryV1(
	input: unknown,
	registry: readonly ObservationRegistryEntryV1[],
): TheoryValidationResult {
	const parsed = CharacterTheoryV1Schema.safeParse(input);
	if (!parsed.success) {
		return {
			ok: false,
			theory: null,
			issues: parsed.error.issues.map((issue) => ({
				code: 'SCHEMA_INVALID' as const,
				severity: 'error' as const,
				path: issue.path.join('.'),
				message: issue.message,
			})),
		};
	}
	const theory = parsed.data;
	const issues: TheoryIssue[] = [];
	const err = (code: TheoryIssueCode, path: string, message: string) =>
		issues.push({ code, severity: 'error', path, message });
	const warn = (code: TheoryIssueCode, path: string, message: string) =>
		issues.push({ code, severity: 'warning', path, message });

	const byId = new Map(registry.map((entry) => [entry.observationId, entry]));
	const expectedProvenance = theory.scenarioMode === 'SYNTHETIC_STORY' ? 'SYNTHETIC_FIXTURE' : 'CASE_EVIDENCE';

	const checkObservation = (observationId: string, path: string) => {
		const entry = byId.get(observationId);
		if (!entry) {
			err('UNKNOWN_OBSERVATION', path, `Observation ${observationId} is not in the admitted registry`);
			return null;
		}
		if (entry.provenanceClass !== expectedProvenance) {
			err('SCENARIO_PROVENANCE_MIXED', path, `${theory.scenarioMode} may cite only ${expectedProvenance} observations`);
		}
		return entry;
	};

	if (theory.intervalMs[1] < theory.intervalMs[0]) err('INTERVAL_INVERTED', 'intervalMs', 'Interval end precedes start');

	const seen = new Set<string>();
	theory.hypotheses.forEach((hypothesis, index) => {
		const base = `hypotheses.${index}`;
		if (seen.has(hypothesis.id)) err('DUPLICATE_HYPOTHESIS_ID', `${base}.id`, `Duplicate hypothesis ${hypothesis.id}`);
		seen.add(hypothesis.id);

		const supporting = hypothesis.supportingObservationIds
			.map((obs, i) => checkObservation(obs, `${base}.supportingObservationIds.${i}`))
			.filter((entry): entry is ObservationRegistryEntryV1 => entry !== null);
		hypothesis.contradictingObservationIds.forEach((obs, i) =>
			checkObservation(obs, `${base}.contradictingObservationIds.${i}`),
		);

		const contradicting = new Set(hypothesis.contradictingObservationIds);
		for (const obs of hypothesis.supportingObservationIds) {
			if (contradicting.has(obs)) {
				err('OBSERVATION_BOTH_SUPPORTS_AND_CONTRADICTS', base, `Observation ${obs} is listed on both sides`);
			}
		}

		if (hypothesis.reviewStatus === 'REVIEWED' && supporting.length === 0) {
			err('REVIEWED_WITHOUT_SUPPORT', `${base}.reviewStatus`, 'A reviewed hypothesis needs at least one supporting observation');
		}

		if (MENTAL_STATE_KINDS.has(hypothesis.kind) && supporting.length > 0 && supporting.every((e) => VISUAL_ONLY.has(e.modality))) {
			const message = `${hypothesis.kind} cannot rest on appearance or movement alone`;
			if (hypothesis.reviewStatus === 'REVIEWED') err('MENTAL_STATE_FROM_APPEARANCE_ONLY', base, message);
			else warn('MENTAL_STATE_FROM_APPEARANCE_ONLY', base, message);
		}
	});

	if (theory.linkedPersonId !== null) {
		if (theory.identityObservationIds.length === 0) {
			err('IDENTITY_LINK_UNGROUNDED', 'linkedPersonId', 'A track-to-person link needs identity observations');
		}
		theory.identityObservationIds.forEach((obs, i) => checkObservation(obs, `identityObservationIds.${i}`));
	}

	const legal = theory.legalAssessment;
	const anyLegal = legal.jurisdictionId !== null || legal.offenseCitation !== null || legal.legalRuleRevision !== null || legal.requiredElements.length > 0;
	if (anyLegal && (legal.jurisdictionId === null || legal.offenseCitation === null || legal.legalRuleRevision === null)) {
		err('LEGAL_ASSESSMENT_INCOMPLETE', 'legalAssessment', 'Jurisdiction, offense citation and rule revision must all be set together');
	}
	const required = new Set(legal.requiredElements);
	legal.unresolvedElements.forEach((element, i) => {
		if (!required.has(element)) err('UNRESOLVED_ELEMENT_NOT_REQUIRED', `legalAssessment.unresolvedElements.${i}`, `${element} is not a required element`);
	});

	if (theory.reviewerApproved) {
		if (theory.reviewerId === null) err('APPROVAL_WITHOUT_REVIEWER', 'reviewerId', 'Approval requires a named reviewer');
		else if (theory.reviewerId === theory.authorId) err('SELF_REVIEW', 'reviewerId', 'The author cannot approve their own theory');
	}

	if (issues.some((issue) => issue.severity === 'error')) return { ok: false, theory: null, issues };
	return { ok: true, theory, issues };
}
