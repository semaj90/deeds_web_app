/**
 * Synthetic CASE-REASONING-01 fixture over the fictional North Quay bank seed.
 * Everything here is fictional: the rule, the jurisdiction, the theory and the inquiries.
 * It exists to test abstention and gating, not to model any real law.
 */
import { fictionalBankCaseSeedV1 } from './fictional-bank-case-seed-v1.js';
import {
	CASE_REASONING_NOTICE_V1,
	type CharacterTheoryV1,
	type ObservationRegistryEntryV1,
} from '../case-reasoning/character-theory-v1.js';
import type { OffenseRuleV1 } from '../case-reasoning/offense-element-matrix-v1.js';
import type { InquiryCandidateV1 } from '../case-reasoning/next-best-inquiry-v1.js';

/** Build the observation registry from the seed's transcripts and event citations. */
export function fictionalBankObservationRegistryV1(): ObservationRegistryEntryV1[] {
	const entries = new Map<string, ObservationRegistryEntryV1>();
	const add = (entry: ObservationRegistryEntryV1) => {
		if (!entries.has(entry.observationId)) entries.set(entry.observationId, entry);
	};
	for (const item of fictionalBankCaseSeedV1.evidence) {
		for (const segment of item.transcriptSegments) {
			add({ observationId: segment.segmentId, evidenceId: item.evidenceId, sourceRevision: item.sourceRevision, provenanceClass: 'SYNTHETIC_FIXTURE', modality: 'STATEMENT' });
		}
	}
	for (const scene of fictionalBankCaseSeedV1.scenes) {
		for (const citation of scene.intent.events.flatMap((event) => event.citations)) {
			if (citation.source === 'image_observation') {
				add({ observationId: citation.observation_id, evidenceId: citation.evidence_id, sourceRevision: citation.source_revision, provenanceClass: 'SYNTHETIC_FIXTURE', modality: 'VISUAL_MOTION' });
			} else if (citation.source === 'timeline_event') {
				add({ observationId: citation.event_ref, evidenceId: citation.evidence_id, sourceRevision: citation.source_revision, provenanceClass: 'SYNTHETIC_FIXTURE', modality: 'SYSTEM_LOG' });
			}
		}
	}
	return [...entries.values()].sort((a, b) => a.observationId.localeCompare(b.observationId));
}

const rearEvidence = fictionalBankCaseSeedV1.evidence.find((item) => item.label === 'Bank rear corridor camera')!;

export const fictionalRobberyRuleV1: OffenseRuleV1 = {
	schema: 'atlas.offense-rule.v1',
	jurisdictionId: 'fictional:morrow-bay',
	offenseCitation: 'Morrow Bay Fictional Code §1 (robbery, fictional)',
	ruleRevision: `sha256:${'a'.repeat(64)}`,
	authorityStatus: 'SYNTHETIC_FICTIONAL',
	sourceSpan: 'fixture:fictional-robbery-rule-v1#elements',
	elements: [
		{ elementId: 'E-CONDUCT', elementType: 'CONDUCT', description: 'Taking property from a person or their presence by force or fear.', mentalState: null },
		{ elementId: 'E-CIRCUMSTANCE', elementType: 'CIRCUMSTANCE', description: 'The property belonged to another.', mentalState: null },
		{ elementId: 'E-INTENT', elementType: 'MENTAL_STATE', description: 'Purpose to permanently deprive the owner of the property.', mentalState: { framework: 'MPC_TEACHING_FRAMEWORK', level: 'PURPOSEFUL' } },
	],
};

export const fictionalPoi02TheoryV1: CharacterTheoryV1 = {
	schema: 'atlas.character-theory.v1',
	theoryId: 'THEORY-POI-02-REAR-v1',
	actorTrackId: 'POI-02',
	linkedPersonId: null,
	identityObservationIds: [],
	scenarioMode: 'SYNTHETIC_STORY',
	sourceRevision: rearEvidence.sourceRevision,
	analysisRevision: 'fictional-fixture-analysis-v1',
	intervalMs: [11_000, 16_000],
	hypotheses: [
		{ id: 'H-MOVED', kind: 'OBSERVATION_INTERPRETATION', proposition: 'The figure tracked as POI-02 moved toward the rear corridor.', supportingObservationIds: ['FIXTURE-REAR-OBS-01'], contradictingObservationIds: [], missingEvidence: ['Camera pose stabilization for BANK-CAM-REAR-02', 'Adjacent frames around 12.1 s'], bearsOnElementIds: ['E-CONDUCT'], reviewStatus: 'UNREVIEWED' },
		{ id: 'H-CAMERA', kind: 'OBSERVATION_INTERPRETATION', proposition: 'Camera movement contributed to the apparent displacement.', supportingObservationIds: [], contradictingObservationIds: [], missingEvidence: ['Stabilization comparison'], bearsOnElementIds: [], reviewStatus: 'UNREVIEWED' },
		{ id: 'H-OPPORTUNITY', kind: 'OPPORTUNITY', proposition: 'POI-02 was inside the branch during the alarm interval.', supportingObservationIds: ['FIXTURE-REAR-OBS-01', 'CAD-FIXTURE-ALARM-01'], contradictingObservationIds: [], missingEvidence: ['Reviewed clock transform between BANK-CAM-REAR-02 and CAD-SYSTEM'], bearsOnElementIds: [], reviewStatus: 'UNREVIEWED' },
		{ id: 'H-INTENT', kind: 'INTENT', proposition: 'POI-02 acted with purpose to take property.', supportingObservationIds: ['FIXTURE-REAR-OBS-01'], contradictingObservationIds: [], missingEvidence: ['Any non-visual source bearing on purpose'], bearsOnElementIds: ['E-INTENT'], reviewStatus: 'UNREVIEWED' },
		{ id: 'H-ALT-EXIT', kind: 'ALTERNATIVE_EXPLANATION', proposition: 'Movement toward the rear corridor was unrelated to the alleged demand (for example, seeking an exit).', supportingObservationIds: [], contradictingObservationIds: [], missingEvidence: ['Rear corridor layout and exit signage', 'Witness account of POI-02 specifically'], bearsOnElementIds: ['E-CONDUCT'], reviewStatus: 'UNREVIEWED' },
	],
	legalAssessment: {
		jurisdictionId: fictionalRobberyRuleV1.jurisdictionId,
		offenseCitation: fictionalRobberyRuleV1.offenseCitation,
		legalRuleRevision: fictionalRobberyRuleV1.ruleRevision,
		requiredElements: ['E-CONDUCT', 'E-CIRCUMSTANCE', 'E-INTENT'],
		unresolvedElements: ['E-CONDUCT', 'E-CIRCUMSTANCE', 'E-INTENT'],
	},
	authorId: 'analyst-fixture-1',
	reviewerApproved: false,
	reviewerId: null,
	notice: CASE_REASONING_NOTICE_V1,
};

export const fictionalPoi02InquiriesV1: InquiryCandidateV1[] = [
	{ inquiryId: 'Q-CAMERA-POSE', description: 'Verify the rear camera pose and inspect adjacent frames.', discriminatesHypothesisIds: ['H-MOVED', 'H-CAMERA'], cost: 0.2, privacyImpact: 'LOW', requiresHumanApproval: false },
	{ inquiryId: 'Q-CLOCK-ALIGN', description: 'Propose a reviewed clock transform between the rear camera and the CAD log.', discriminatesHypothesisIds: ['H-OPPORTUNITY'], cost: 0.4, privacyImpact: 'LOW', requiresHumanApproval: false },
	{ inquiryId: 'Q-LAYOUT', description: 'Obtain the rear corridor layout and exit signage.', discriminatesHypothesisIds: ['H-ALT-EXIT'], cost: 0.3, privacyImpact: 'LOW', requiresHumanApproval: false },
	{ inquiryId: 'Q-PURPOSE-INTERVIEW', description: 'Request an interview question about purpose.', discriminatesHypothesisIds: ['H-INTENT'], cost: 0.6, privacyImpact: 'MEDIUM', requiresHumanApproval: true },
];
