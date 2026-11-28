/**
 * CASE-REASONING-01: Evidence-Grounded Character Hypotheses, Legal-Elements Matrix,
 * Next-Best-Inquiry Recommender, and Adapter Boundary Policy (v1).
 *
 * Three-layer separation:
 * 1. Observed world (`ObservedEventV1`) — immutable source-linked events & tracks.
 * 2. Competing explanations (`CharacterTheoryV1`, `HypothesisV1`) — unpromoted proposals.
 * 3. Legal element analysis (`LegalElementsMatrixV1`) — jurisdiction/rule-versioned elements.
 *
 * Guardrails:
 * - Never stores mental state as a mutable string on a Three.js actor.
 * - Never computes a global `criminalIntentScore` or `guiltProbability`.
 * - Isolates `SYNTHETIC_STORY` from `REAL_CASE_HYPOTHESIS`.
 * - Enforces jurisdiction-specific legal rule revisions (never substitutes CA for federal).
 */
import { z } from 'zod';

export const GEMMA4_LEGAL_RESEARCH_NOTICE_V1 =
	'Gemma 4 Legal is an AI research and scene-analysis assistant, not a lawyer. Its outputs are not legal advice, factual findings, diagnoses, or determinations of guilt. Qualified professionals must review consequential legal conclusions.' as const;

export const ReviewStatusSchema = z.enum(['UNREVIEWED', 'DISPUTED', 'REVIEWED', 'REJECTED']);
export type ReviewStatus = z.infer<typeof ReviewStatusSchema>;

export const HypothesisKindSchema = z.enum([
	'MOTIVE',
	'KNOWLEDGE',
	'INTENT',
	'OPPORTUNITY',
	'CAPABILITY',
	'CAUSATION',
	'ALTERNATIVE_EXPLANATION',
]);
export type HypothesisKind = z.infer<typeof HypothesisKindSchema>;

export const ScenarioModeSchema = z.enum(['SYNTHETIC_STORY', 'REAL_CASE_HYPOTHESIS']);
export type ScenarioMode = z.infer<typeof ScenarioModeSchema>;

export const HypothesisV1Schema = z
	.object({
		id: z.string().min(1),
		proposition: z.string().min(1),
		kind: HypothesisKindSchema,
		supportingObservationIds: z.array(z.string().min(1)),
		contradictingObservationIds: z.array(z.string().min(1)),
		missingEvidence: z.array(z.string().min(1)),
		reviewStatus: ReviewStatusSchema,
	})
	.strict();
export type HypothesisV1 = z.infer<typeof HypothesisV1Schema>;

export const CharacterTheoryV1Schema = z
	.object({
		schema: z.literal('atlas.character-theory.v1'),
		// A visual track is NOT a verified identity.
		actorTrackId: z.string().min(1),
		linkedPersonId: z.string().min(1).nullable(),
		scenarioMode: ScenarioModeSchema,
		sourceRevision: z.string().min(1),
		analysisRevision: z.string().min(1),
		intervalMs: z.tuple([z.number().finite(), z.number().finite()]).refine(
			([start, end]) => end >= start,
			{ message: 'intervalMs[1] must be >= intervalMs[0]' },
		),
		hypotheses: z.array(HypothesisV1Schema).min(1),
		legalAssessment: z
			.object({
				jurisdictionId: z.string().min(1).nullable(),
				offenseCitation: z.string().min(1).nullable(),
				legalRuleRevision: z.string().min(1).nullable(),
				requiredElements: z.array(z.string().min(1)),
				unresolvedElements: z.array(z.string().min(1)),
			})
			.strict(),
		reviewerApproved: z.boolean(),
		canonicalAuthority: z.literal(false).default(false),
		notice: z.literal(GEMMA4_LEGAL_RESEARCH_NOTICE_V1).default(GEMMA4_LEGAL_RESEARCH_NOTICE_V1),
	})
	.strict()
	.superRefine((val, ctx) => {
		if (val.scenarioMode === 'REAL_CASE_HYPOTHESIS') {
			for (let i = 0; i < val.hypotheses.length; i++) {
				const h = val.hypotheses[i];
				if (h.reviewStatus === 'REVIEWED' && h.supportingObservationIds.length === 0) {
					ctx.addIssue({
						code: z.ZodIssueCode.custom,
						path: ['hypotheses', i, 'supportingObservationIds'],
						message: 'REAL_CASE_HYPOTHESIS cannot mark a hypothesis REVIEWED without supportingObservationIds.',
					});
				}
				if (h.supportingObservationIds.length === 0 && h.missingEvidence.length === 0) {
					ctx.addIssue({
						code: z.ZodIssueCode.custom,
						path: ['hypotheses', i, 'missingEvidence'],
						message: 'REAL_CASE_HYPOTHESIS with no supporting observations must declare missingEvidence.',
					});
				}
			}
			if (val.reviewerApproved && !val.hypotheses.some((h) => h.supportingObservationIds.length > 0)) {
				ctx.addIssue({
					code: z.ZodIssueCode.custom,
					path: ['reviewerApproved'],
					message: 'REAL_CASE_HYPOTHESIS cannot be reviewerApproved without at least one observation-backed hypothesis.',
				});
			}
		}
	});
export type CharacterTheoryV1 = z.infer<typeof CharacterTheoryV1Schema>;

export const ObservedEventV1Schema = z
	.object({
		observationId: z.string().min(1),
		actorTrackId: z.string().min(1),
		linkedPersonId: z.string().min(1).nullable(),
		intervalMs: z.tuple([z.number().finite(), z.number().finite()]),
		location: z.string().min(1),
		summary: z.string().min(1),
		sourceRef: z.string().min(1),
		sourceRevision: z.string().min(1),
		cameraMotionCompensated: z.boolean().default(true),
	})
	.strict();
export type ObservedEventV1 = z.infer<typeof ObservedEventV1Schema>;

export const LegalElementTypeSchema = z.enum([
	'CONDUCT',
	'CIRCUMSTANCE',
	'RESULT',
	'MENTAL_ELEMENT',
	'DEFENSE_EXCEPTION',
]);
export type LegalElementType = z.infer<typeof LegalElementTypeSchema>;

export const ProofStatusSchema = z.enum(['SUPPORTED', 'DISPUTED', 'UNKNOWN', 'CONTRADICTED']);
export type ProofStatus = z.infer<typeof ProofStatusSchema>;

export const MpcMentalStateSchema = z.enum([
	'PURPOSEFUL',
	'KNOWING',
	'RECKLESS',
	'CRIMINALLY_NEGLIGENT',
]);
export type MpcMentalState = z.infer<typeof MpcMentalStateSchema>;

export const LegalElementRecordV1Schema = z
	.object({
		elementId: z.string().min(1),
		elementType: LegalElementTypeSchema,
		inquiry: z.string().min(1),
		requiredRecord: z.string().min(1),
		statutoryOrInstructionRef: z.string().min(1),
		mpcTeachingAnalogue: MpcMentalStateSchema.nullable().default(null),
		supportingObservationIds: z.array(z.string().min(1)),
		contraryObservationIds: z.array(z.string().min(1)),
		missingProof: z.array(z.string().min(1)),
		proofStatus: ProofStatusSchema,
	})
	.strict();
export type LegalElementRecordV1 = z.infer<typeof LegalElementRecordV1Schema>;

export const LegalElementsMatrixV1Schema = z
	.object({
		schema: z.literal('atlas.legal-elements-matrix.v1'),
		jurisdictionId: z.string().min(1),
		offenseCitation: z.string().min(1),
		legalRuleRevision: z.string().min(1),
		elements: z.array(LegalElementRecordV1Schema).min(1),
		canonicalAuthority: z.literal(false).default(false),
		notice: z.literal(GEMMA4_LEGAL_RESEARCH_NOTICE_V1).default(GEMMA4_LEGAL_RESEARCH_NOTICE_V1),
	})
	.strict();
export type LegalElementsMatrixV1 = z.infer<typeof LegalElementsMatrixV1Schema>;

export interface OffenseRuleTemplateV1 {
	jurisdictionId: string;
	offenseCitation: string;
	legalRuleRevision: string;
	title: string;
	elements: Array<{
		elementId: string;
		elementType: LegalElementType;
		inquiry: string;
		requiredRecord: string;
		statutoryOrInstructionRef: string;
		mpcTeachingAnalogue: MpcMentalState | null;
	}>;
}

const OFFENSE_RULE_REGISTRY_V1: readonly OffenseRuleTemplateV1[] = [
	{
		jurisdictionId: 'US-CA',
		offenseCitation: 'CA Penal Code §459 / §20',
		legalRuleRevision: 'CALCRIM-2026.1',
		title: 'California Burglary — Union of Act and Intent',
		elements: [
			{
				elementId: 'ca-459-conduct',
				elementType: 'CONDUCT',
				inquiry: 'What entry act into a building or locked structure is evidenced?',
				requiredRecord: 'Observation of physical entry or crossing of threshold',
				statutoryOrInstructionRef: 'CA Penal Code §459; CALCRIM No. 1700 (2026)',
				mpcTeachingAnalogue: null,
			},
			{
				elementId: 'ca-459-circumstance',
				elementType: 'CIRCUMSTANCE',
				inquiry: 'Was the structure a covered building/room and did the actor lack authorization?',
				requiredRecord: 'Premises boundary, access-control log, authorization status',
				statutoryOrInstructionRef: 'CALCRIM No. 1700 (2026)',
				mpcTeachingAnalogue: 'KNOWING',
			},
			{
				elementId: 'ca-459-mental',
				elementType: 'MENTAL_ELEMENT',
				inquiry: 'At the moment of entry, is there circumstantial evidence of specific intent to commit theft or a felony?',
				requiredRecord: 'CA Penal Code §20 union of act & intent; CALCRIM No. 225/250',
				statutoryOrInstructionRef: 'CA Penal Code §20; CALCRIM No. 225, 250, 1700 (2026)',
				mpcTeachingAnalogue: 'PURPOSEFUL',
			},
			{
				elementId: 'ca-459-defense',
				elementType: 'DEFENSE_EXCEPTION',
				inquiry: 'Is there evidence of authorization, mistake of fact, or camera/perception artifact?',
				requiredRecord: 'Authorization logs, stabilization check, witness visibility',
				statutoryOrInstructionRef: 'CALCRIM No. 3406 (2026)',
				mpcTeachingAnalogue: null,
			},
		],
	},
	{
		jurisdictionId: 'US-FED',
		offenseCitation: '18 U.S.C. §1343',
		legalRuleRevision: 'FED-2026.1',
		title: 'Federal Wire Fraud',
		elements: [
			{
				elementId: 'fed-1343-conduct',
				elementType: 'CONDUCT',
				inquiry: 'What interstate wire transmission or scheme-related act occurred?',
				requiredRecord: 'Authenticated transmission record or server log',
				statutoryOrInstructionRef: '18 U.S.C. §1343',
				mpcTeachingAnalogue: null,
			},
			{
				elementId: 'fed-1343-mental',
				elementType: 'MENTAL_ELEMENT',
				inquiry: 'Does evidence show knowing participation in a scheme with specific intent to defraud?',
				requiredRecord: 'Contemporaneous communications, knowledge of falsity',
				statutoryOrInstructionRef: '18 U.S.C. §1343 (specific intent to defraud)',
				mpcTeachingAnalogue: 'PURPOSEFUL',
			},
		],
	},
];

/**
 * Looks up offense elements strictly by `(jurisdictionId, offenseCitation, legalRuleRevision)`.
 * Fails closed on jurisdiction or revision mismatch so a state instruction never substitutes for federal law.
 */
export function lookupOffenseElementsV1(query: {
	jurisdictionId: string;
	offenseCitation: string;
	legalRuleRevision: string;
}): OffenseRuleTemplateV1 {
	const match = OFFENSE_RULE_REGISTRY_V1.find(
		(r) =>
			r.jurisdictionId === query.jurisdictionId &&
			r.offenseCitation === query.offenseCitation &&
			r.legalRuleRevision === query.legalRuleRevision,
	);
	if (!match) {
		throw new Error(
			`OFFENSE_RULE_NOT_FOUND jurisdiction=${query.jurisdictionId} citation=${query.offenseCitation} rev=${query.legalRuleRevision}`,
		);
	}
	return match;
}

export function buildLegalElementsMatrixV1(input: {
	jurisdictionId: string;
	offenseCitation: string;
	legalRuleRevision: string;
	evidenceByElementId: Record<
		string,
		{
			supportingObservationIds?: string[];
			contraryObservationIds?: string[];
			missingProof?: string[];
		}
	>;
}): LegalElementsMatrixV1 {
	const rule = lookupOffenseElementsV1(input);
	const elements: LegalElementRecordV1[] = rule.elements.map((el) => {
		const ev = input.evidenceByElementId[el.elementId] ?? {};
		const supporting = ev.supportingObservationIds ?? [];
		const contrary = ev.contraryObservationIds ?? [];
		const missing = ev.missingProof ?? [];
		let proofStatus: ProofStatus = 'UNKNOWN';
		if (supporting.length > 0 && contrary.length > 0) proofStatus = 'DISPUTED';
		else if (contrary.length > 0 && supporting.length === 0) proofStatus = 'CONTRADICTED';
		else if (supporting.length > 0 && missing.length === 0) proofStatus = 'SUPPORTED';
		else if (supporting.length > 0 && missing.length > 0) proofStatus = 'DISPUTED';

		return {
			...el,
			supportingObservationIds: supporting,
			contraryObservationIds: contrary,
			missingProof: missing,
			proofStatus,
		};
	});

	return LegalElementsMatrixV1Schema.parse({
		schema: 'atlas.legal-elements-matrix.v1',
		jurisdictionId: rule.jurisdictionId,
		offenseCitation: rule.offenseCitation,
		legalRuleRevision: rule.legalRuleRevision,
		elements,
		canonicalAuthority: false,
		notice: GEMMA4_LEGAL_RESEARCH_NOTICE_V1,
	});
}

export const InquiryCandidateV1Schema = z
	.object({
		actionId: z.string().min(1),
		title: z.string().min(1),
		targetHypothesisIds: z.array(z.string().min(1)).min(1),
		expectedInfoGain: z.number().min(0).max(1),
		evidenceQuality: z.number().min(0).max(1),
		cost: z.number().min(0).max(1),
		privacyImpact: z.number().min(0).max(1),
		requiresHumanApproval: z.boolean(),
		prerequisiteVerifyAction: z.boolean().default(false),
		rationale: z.string().min(1),
	})
	.strict();
export type InquiryCandidateV1 = z.infer<typeof InquiryCandidateV1Schema>;

export interface RankedInquiryV1 extends InquiryCandidateV1 {
	utilityScore: number;
}

export function rankNextBestInquiriesV1(input: {
	theory: CharacterTheoryV1;
	candidates: readonly InquiryCandidateV1[];
}): {
	schema: 'atlas.next-best-inquiry.v1';
	recommended: RankedInquiryV1 | null;
	alternatives: RankedInquiryV1[];
	abstentionValid: boolean;
	explanation: string;
	notice: typeof GEMMA4_LEGAL_RESEARCH_NOTICE_V1;
} {
	const theory = CharacterTheoryV1Schema.parse(input.theory);
	const parsedCandidates = input.candidates.map((c) => InquiryCandidateV1Schema.parse(c));

	const scored: RankedInquiryV1[] = parsedCandidates
		.map((c) => {
			// Optimize uncertainty reduction, evidence quality, and verification prerequisites;
			// penalize cost, privacy impact, and unapproved intrusive steps.
			const utilityScore = Number(
				(
					0.5 * c.expectedInfoGain +
					0.3 * c.evidenceQuality +
					(c.prerequisiteVerifyAction ? 0.15 : 0) -
					0.15 * c.cost -
					0.15 * c.privacyImpact
				).toFixed(6),
			);
			return { ...c, utilityScore };
		})
		.sort((a, b) => b.utilityScore - a.utilityScore || a.actionId.localeCompare(b.actionId));

	const hasUnresolved = theory.hypotheses.some((h) => h.missingEvidence.length > 0);
	const recommended = scored[0] ?? null;

	return {
		schema: 'atlas.next-best-inquiry.v1',
		recommended,
		alternatives: scored.slice(1),
		abstentionValid: hasUnresolved || !theory.reviewerApproved,
		explanation: recommended
			? `Prioritized "${recommended.title}" to reduce uncertainty on [${recommended.targetHypothesisIds.join(', ')}] before any intent interpretation.`
			: 'No authorized inquiry candidates provided; UNKNOWN remains valid.',
		notice: GEMMA4_LEGAL_RESEARCH_NOTICE_V1,
	};
}

export const ADAPTER_POLICY_V1 = {
	general_evidence_extraction: {
		adapterName: null,
		productionAllowed: true,
		requiresBenchmark: false,
	},
	legal_element_synthesis: {
		adapterName: 'legal-elements',
		productionAllowed: true,
		requiresBenchmark: true,
	},
	scene_storyboard_planning: {
		adapterName: 'scene-planner',
		productionAllowed: true,
		requiresBenchmark: true,
	},
	hypothesis_review: {
		adapterName: 'hypothesis-review',
		productionAllowed: true,
		requiresBenchmark: true,
	},
	selfplay_experimental: {
		adapterName: 'selfplay-experimental',
		productionAllowed: false,
		requiresBenchmark: true,
	},
} as const;

export type AdapterTaskKindV1 = keyof typeof ADAPTER_POLICY_V1;

export function validateAdapterSwitchV1(input: {
	task: AdapterTaskKindV1;
	boundary: 'request' | 'job' | 'mid_stream';
	environment: 'production' | 'experimental';
	baseModelHash: string;
	expectedBaseModelHash: string;
	architectureCompatible: boolean;
	tensorCompatible: boolean;
	provenanceVerified: boolean;
	benchmarkPassed: boolean;
	authorized: boolean;
}): { allowed: boolean; adapterName: string | null; reason: string } {
	if (input.boundary === 'mid_stream') {
		return { allowed: false, adapterName: null, reason: 'ADAPTER_SWITCH_MID_STREAM_FORBIDDEN' };
	}
	const policy = ADAPTER_POLICY_V1[input.task];
	if (input.environment === 'production' && !policy.productionAllowed) {
		return { allowed: false, adapterName: policy.adapterName, reason: 'EXPERIMENTAL_ADAPTER_IN_PRODUCTION_FORBIDDEN' };
	}
	if (!input.authorized) {
		return { allowed: false, adapterName: policy.adapterName, reason: 'ADAPTER_NOT_AUTHORIZED' };
	}
	if (input.baseModelHash !== input.expectedBaseModelHash) {
		return { allowed: false, adapterName: policy.adapterName, reason: 'BASE_MODEL_HASH_MISMATCH' };
	}
	if (!input.architectureCompatible || !input.tensorCompatible || !input.provenanceVerified) {
		return { allowed: false, adapterName: policy.adapterName, reason: 'ADAPTER_COMPATIBILITY_OR_PROVENANCE_FAILED' };
	}
	if (policy.requiresBenchmark && !input.benchmarkPassed) {
		return { allowed: false, adapterName: policy.adapterName, reason: 'ADAPTER_BENCHMARK_REQUIRED' };
	}
	return { allowed: true, adapterName: policy.adapterName, reason: 'OK' };
}
