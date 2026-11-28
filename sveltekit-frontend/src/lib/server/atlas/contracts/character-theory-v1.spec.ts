import { describe, expect, it } from 'vitest';
import {
	buildLegalElementsMatrixV1,
	CharacterTheoryV1Schema,
	GEMMA4_LEGAL_RESEARCH_NOTICE_V1,
	lookupOffenseElementsV1,
	rankNextBestInquiriesV1,
	validateAdapterSwitchV1,
} from './character-theory-v1.js';

describe('CASE-REASONING-01 CharacterTheoryV1 & Legal-Elements Matrix', () => {
	it('rejects global guiltProbability / criminalIntentScore and ungrounded REAL_CASE_HYPOTHESIS review', () => {
		const withGlobalScore = {
			schema: 'atlas.character-theory.v1',
			actorTrackId: 'track_hallway_01',
			linkedPersonId: null,
			scenarioMode: 'REAL_CASE_HYPOTHESIS',
			sourceRevision: 'src-rev-001',
			analysisRevision: 'ana-rev-001',
			intervalMs: [600000, 605000],
			hypotheses: [
				{
					id: 'hyp_a',
					proposition: 'Figure moved through hallway',
					kind: 'ALTERNATIVE_EXPLANATION',
					supportingObservationIds: ['obs_cam_2205'],
					contradictingObservationIds: [],
					missingEvidence: ['camera-pose-stabilization'],
					reviewStatus: 'UNREVIEWED',
				},
			],
			legalAssessment: {
				jurisdictionId: 'US-CA',
				offenseCitation: 'CA Penal Code §459 / §20',
				legalRuleRevision: 'CALCRIM-2026.1',
				requiredElements: ['ca-459-conduct', 'ca-459-mental'],
				unresolvedElements: ['ca-459-mental'],
			},
			reviewerApproved: false,
			guiltProbability: 0.87,
		};
		expect(CharacterTheoryV1Schema.safeParse(withGlobalScore).success).toBe(false);

		const ungroundedReviewed = {
			schema: 'atlas.character-theory.v1',
			actorTrackId: 'track_hallway_01',
			linkedPersonId: null,
			scenarioMode: 'REAL_CASE_HYPOTHESIS',
			sourceRevision: 'src-rev-001',
			analysisRevision: 'ana-rev-001',
			intervalMs: [600000, 605000],
			hypotheses: [
				{
					id: 'hyp_intent',
					proposition: 'Intended theft',
					kind: 'INTENT',
					supportingObservationIds: [],
					contradictingObservationIds: [],
					missingEvidence: ['intent-evidence'],
					reviewStatus: 'REVIEWED',
				},
			],
			legalAssessment: {
				jurisdictionId: 'US-CA',
				offenseCitation: 'CA Penal Code §459 / §20',
				legalRuleRevision: 'CALCRIM-2026.1',
				requiredElements: ['ca-459-mental'],
				unresolvedElements: ['ca-459-mental'],
			},
			reviewerApproved: false,
		};
		expect(CharacterTheoryV1Schema.safeParse(ungroundedReviewed).success).toBe(false);
	});

	it('isolates jurisdiction rules and builds element-wise ProofStatus matrix', () => {
		expect(() =>
			lookupOffenseElementsV1({
				jurisdictionId: 'US-FED',
				offenseCitation: '18 U.S.C. §1343',
				legalRuleRevision: 'CALCRIM-2026.1',
			}),
		).toThrow('OFFENSE_RULE_NOT_FOUND');

		const matrix = buildLegalElementsMatrixV1({
			jurisdictionId: 'US-CA',
			offenseCitation: 'CA Penal Code §459 / §20',
			legalRuleRevision: 'CALCRIM-2026.1',
			evidenceByElementId: {
				'ca-459-conduct': {
					supportingObservationIds: ['obs_cam_2205'],
					contraryObservationIds: ['obs_cam_jitter'],
					missingProof: ['camera-pose-stabilization'],
				},
				'ca-459-mental': {
					supportingObservationIds: [],
					missingProof: ['contemporaneous-statements-or-conduct'],
				},
			},
		});

		expect(matrix.notice).toBe(GEMMA4_LEGAL_RESEARCH_NOTICE_V1);
		expect(matrix.canonicalAuthority).toBe(false);
		expect(matrix.elements.find((e) => e.elementId === 'ca-459-conduct')?.proofStatus).toBe('DISPUTED');
		expect(matrix.elements.find((e) => e.elementId === 'ca-459-mental')?.proofStatus).toBe('UNKNOWN');
	});

	it('ranks camera-pose verification ahead of intent inquiry and preserves abstentionValid', () => {
		const theory = CharacterTheoryV1Schema.parse({
			schema: 'atlas.character-theory.v1',
			actorTrackId: 'track_hallway_01',
			linkedPersonId: null,
			scenarioMode: 'REAL_CASE_HYPOTHESIS',
			sourceRevision: 'src-rev-001',
			analysisRevision: 'ana-rev-001',
			intervalMs: [600000, 605000],
			hypotheses: [
				{
					id: 'hyp_a_moved',
					proposition: 'The figure moved through the hallway',
					kind: 'ALTERNATIVE_EXPLANATION',
					supportingObservationIds: ['obs_cam_2205'],
					contradictingObservationIds: [],
					missingEvidence: ['camera-pose-stabilization'],
					reviewStatus: 'DISPUTED',
				},
				{
					id: 'hyp_b_camera',
					proposition: 'Camera movement contributed to apparent displacement',
					kind: 'ALTERNATIVE_EXPLANATION',
					supportingObservationIds: ['obs_cam_jitter'],
					contradictingObservationIds: [],
					missingEvidence: ['adjacent-frame-stabilization'],
					reviewStatus: 'UNREVIEWED',
				},
				{
					id: 'hyp_c_insufficient',
					proposition: 'Available recording is insufficient to distinguish explanations',
					kind: 'ALTERNATIVE_EXPLANATION',
					supportingObservationIds: ['obs_cam_2205'],
					contradictingObservationIds: [],
					missingEvidence: ['adjacent-frames'],
					reviewStatus: 'UNREVIEWED',
				},
			],
			legalAssessment: {
				jurisdictionId: 'US-CA',
				offenseCitation: 'CA Penal Code §459 / §20',
				legalRuleRevision: 'CALCRIM-2026.1',
				requiredElements: ['ca-459-conduct', 'ca-459-mental'],
				unresolvedElements: ['ca-459-conduct', 'ca-459-mental'],
			},
			reviewerApproved: false,
		});

		const ranked = rankNextBestInquiriesV1({
			theory,
			candidates: [
				{
					actionId: 'inq_intent',
					title: 'Request motivation or intent interpretation',
					targetHypothesisIds: ['hyp_a_moved'],
					expectedInfoGain: 0.2,
					evidenceQuality: 0.2,
					cost: 0.4,
					privacyImpact: 0.8,
					requiresHumanApproval: true,
					prerequisiteVerifyAction: false,
					rationale: 'Speculative before motion validation',
				},
				{
					actionId: 'inq_cam_pose',
					title: 'Verify camera pose and inspect adjacent frames',
					targetHypothesisIds: ['hyp_a_moved', 'hyp_b_camera', 'hyp_c_insufficient'],
					expectedInfoGain: 0.92,
					evidenceQuality: 0.95,
					cost: 0.1,
					privacyImpact: 0.05,
					requiresHumanApproval: false,
					prerequisiteVerifyAction: true,
					rationale: 'Distinguishes physical motion from camera jitter',
				},
			],
		});

		expect(ranked.abstentionValid).toBe(true);
		expect(ranked.recommended?.actionId).toBe('inq_cam_pose');
		expect(ranked.alternatives[0]?.actionId).toBe('inq_intent');
	});

	it('enforces adapter boundary, hash match, and nonproduction isolation', () => {
		expect(
			validateAdapterSwitchV1({
				task: 'selfplay_experimental',
				boundary: 'request',
				environment: 'production',
				baseModelHash: 'sha256:abc',
				expectedBaseModelHash: 'sha256:abc',
				architectureCompatible: true,
				tensorCompatible: true,
				provenanceVerified: true,
				benchmarkPassed: true,
				authorized: true,
			}),
		).toEqual({
			allowed: false,
			adapterName: 'selfplay-experimental',
			reason: 'EXPERIMENTAL_ADAPTER_IN_PRODUCTION_FORBIDDEN',
		});

		expect(
			validateAdapterSwitchV1({
				task: 'legal_element_synthesis',
				boundary: 'mid_stream',
				environment: 'production',
				baseModelHash: 'sha256:abc',
				expectedBaseModelHash: 'sha256:abc',
				architectureCompatible: true,
				tensorCompatible: true,
				provenanceVerified: true,
				benchmarkPassed: true,
				authorized: true,
			}).reason,
		).toBe('ADAPTER_SWITCH_MID_STREAM_FORBIDDEN');

		expect(
			validateAdapterSwitchV1({
				task: 'legal_element_synthesis',
				boundary: 'request',
				environment: 'production',
				baseModelHash: 'sha256:abc',
				expectedBaseModelHash: 'sha256:abc',
				architectureCompatible: true,
				tensorCompatible: true,
				provenanceVerified: true,
				benchmarkPassed: true,
				authorized: true,
			}),
		).toEqual({
			allowed: true,
			adapterName: 'legal-elements',
			reason: 'OK',
		});
	});
});
