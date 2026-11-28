import type { PageServerLoad } from './$types';
import {
	buildLegalElementsMatrixV1,
	CharacterTheoryV1Schema,
	GEMMA4_LEGAL_RESEARCH_NOTICE_V1,
	rankNextBestInquiriesV1,
} from '$lib/server/atlas/contracts/character-theory-v1.js';
import {
	compressEvidenceGraphToIrreducibleV1,
	packDetectiveLutShorttableV1,
} from '$lib/server/atlas/contracts/detective-evidence-lut-bridge-v1.js';

export const load: PageServerLoad = async () => {
	const theory = CharacterTheoryV1Schema.parse({
		schema: 'atlas.character-theory.v1',
		actorTrackId: 'suspect_a',
		linkedPersonId: null,
		scenarioMode: 'SYNTHETIC_STORY',
		sourceRevision: 'scene-rev-2026-11-28',
		analysisRevision: 'case-reasoning-01-v1',
		intervalMs: [3000, 8000],
		hypotheses: [
			{
				id: 'hyp_a_moved',
				proposition: 'The figure moved through the hallway.',
				kind: 'ALTERNATIVE_EXPLANATION',
				supportingObservationIds: ['obs_cam_2205'],
				contradictingObservationIds: [],
				missingEvidence: ['camera-pose-stabilization'],
				reviewStatus: 'DISPUTED',
			},
			{
				id: 'hyp_b_camera',
				proposition: 'Camera movement contributed to the apparent displacement.',
				kind: 'ALTERNATIVE_EXPLANATION',
				supportingObservationIds: ['obs_cam_jitter'],
				contradictingObservationIds: [],
				missingEvidence: ['adjacent-frame-stabilization'],
				reviewStatus: 'UNREVIEWED',
			},
			{
				id: 'hyp_c_insufficient',
				proposition: 'Available recording is insufficient to distinguish the explanations.',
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
			requiredElements: ['ca-459-conduct', 'ca-459-circumstance', 'ca-459-mental', 'ca-459-defense'],
			unresolvedElements: ['ca-459-conduct', 'ca-459-circumstance', 'ca-459-mental'],
		},
		reviewerApproved: false,
	});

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
			'ca-459-circumstance': {
				supportingObservationIds: [],
				missingProof: ['access-control-log', 'authorization-status'],
			},
			'ca-459-mental': {
				supportingObservationIds: [],
				missingProof: ['contemporaneous-intent-evidence'],
			},
			'ca-459-defense': {
				supportingObservationIds: ['obs_cam_jitter'],
				missingProof: ['stabilization-comparison'],
			},
		},
	});

	const inquiry = rankNextBestInquiriesV1({
		theory,
		candidates: [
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
				rationale: 'Tests camera-motion compensation before any interpretation of motivation or intent.',
			},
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
				rationale: 'Premature while physical motion and identity remain unverified.',
			},
		],
	});

	const irreducibleGraph = compressEvidenceGraphToIrreducibleV1({
		rootId: 'obs_cam_2205',
		nodes: [
			{ id: 'obs_cam_2205', label: 'Hallway Clip (10:05 PM)', kind: 'OBSERVATION' },
			{ id: 'obs_relay_kf90', label: 'Keyframe Relay f_00090', kind: 'OBSERVATION' },
			{ id: 'hyp_a_moved', label: 'Figure moved through hallway', kind: 'HYPOTHESIS' },
			{ id: 'hyp_b_camera', label: 'Camera movement / jitter', kind: 'HYPOTHESIS' },
			{ id: 'hyp_c_insufficient', label: 'Recording insufficient', kind: 'HYPOTHESIS' },
		],
		edges: [
			{ from: 'obs_cam_2205', to: 'obs_relay_kf90', relation: 'LINKS' },
			{ from: 'obs_relay_kf90', to: 'hyp_a_moved', relation: 'SUPPORTS' },
			{ from: 'obs_cam_2205', to: 'hyp_b_camera', relation: 'SUPPORTS' },
			{ from: 'obs_cam_2205', to: 'hyp_c_insufficient', relation: 'SUPPORTS' },
		],
	});

	const rankedList = [
		...(inquiry.recommended ? [inquiry.recommended] : []),
		...inquiry.alternatives,
	];
	const lutBytes = packDetectiveLutShorttableV1(rankedList);

	return {
		detectiveMode: {
			notice: GEMMA4_LEGAL_RESEARCH_NOTICE_V1,
			theory,
			matrix,
			inquiry,
			irreducibleGraph,
			lutShorttable: {
				magic: 'DLUT',
				byteLength: lutBytes.byteLength,
				recordCount: rankedList.length,
			},
		},
	};
};
