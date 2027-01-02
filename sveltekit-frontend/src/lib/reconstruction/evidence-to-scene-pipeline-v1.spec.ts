import { describe, expect, it } from 'vitest';
import {
	EVIDENCE_TO_SCENE_PIPELINE_REVISION_V1,
	classifyEvidenceModalityV1,
	evaluateCaseReconstructionPipelineV1,
	sceneObjectFourIdentitySchemaV1
} from './evidence-to-scene-pipeline-v1.js';

const caseId = '11111111-1111-4111-8111-111111111111';
const evId = '22222222-2222-4222-8222-222222222222';

describe('evidence-to-scene-pipeline-v1', () => {
	it('classifies uploaded evidence modalities across photo, video, audio, spz, glb, document, and measurement', () => {
		expect(classifyEvidenceModalityV1({ mimeType: 'image/jpeg', title: 'scene.jpg' })).toBe('photograph');
		expect(classifyEvidenceModalityV1({ mimeType: 'video/mp4', title: 'cam1.mp4' })).toBe('video');
		expect(classifyEvidenceModalityV1({ mimeType: 'audio/wav', title: '911.wav' })).toBe('audio');
		expect(classifyEvidenceModalityV1({ mimeType: 'application/octet-stream', title: 'room.spz' })).toBe('spatial_capture');
		expect(classifyEvidenceModalityV1({ mimeType: 'model/gltf-binary', title: 'sedan.glb' })).toBe('mesh_asset');
		expect(classifyEvidenceModalityV1({ mimeType: 'application/pdf', title: 'statement.pdf' })).toBe('document');
		expect(classifyEvidenceModalityV1({ mimeType: 'application/json', title: 'room-measurements.json' })).toBe('measurement');
		expect(classifyEvidenceModalityV1({ mimeType: 'application/octet-stream', title: 'mystery.dat' })).toBe('unknown');
	});

	it('enforces the 4-identity scene-object contract and provenance invariants', () => {
		const validMeasured = sceneObjectFourIdentitySchemaV1.parse({
			schema: 'atlas.scene-object-identity.v1',
			objectId: 'veh-01',
			semanticIdentity: { conceptId: 'pa:vehicle.sedan' },
			geometryIdentity: {
				representation: 'mesh',
				assetId: 'mesh-sedan-01',
				artifactSha256: `sha256:${'a'.repeat(64)}`
			},
			spatialIdentity: {
				coordinateFrame: 'GLTF_Y_UP_METERS',
				position: [1, 0, 2],
				bvhAnchorId: 'anchor-01'
			},
			provenance: 'measured',
			calibrationRef: 'cal-rev-01',
			sourceEvidenceIds: [evId],
			canonicalAuthority: false
		});
		expect(validMeasured.provenance).toBe('measured');

		// Missing calibrationRef on measured must fail closed
		expect(
			sceneObjectFourIdentitySchemaV1.safeParse({ ...validMeasured, calibrationRef: undefined }).success
		).toBe(false);

		// Missing sourceEvidenceIds on observed must fail closed
		expect(
			sceneObjectFourIdentitySchemaV1.safeParse({
				...validMeasured,
				provenance: 'observed',
				sourceEvidenceIds: []
			}).success
		).toBe(false);

		// Illustrative cannot claim canonicalAuthority
		expect(
			sceneObjectFourIdentitySchemaV1.safeParse({
				...validMeasured,
				provenance: 'illustrative',
				canonicalAuthority: true
			}).success
		).toBe(false);
	});

	it('evaluates the 8-step case reconstruction workflow honestly with feature-gate visibility', () => {
		const summary = evaluateCaseReconstructionPipelineV1({
			caseId,
			availableEvidence: [
				{ id: evId, title: 'photo.jpg', mimeType: 'image/jpeg' },
				{ id: '33333333-3333-4333-8333-333333333333', title: 'scan.spz', mimeType: 'application/octet-stream' }
			],
			activeEvidenceJobCount: 1,
			totalProcessingJobCount: 2,
			markerCount: 3,
			assetCount: 1,
			savedSceneCount: 0,
			facetCount: 2,
			scenePersistenceEnabled: false,
			sceneGenerationJobsEnabled: false,
			latestExportStatus: null,
			loadError: null
		});

		expect(summary.revision).toBe(EVIDENCE_TO_SCENE_PIPELINE_REVISION_V1);
		expect(summary.steps).toHaveLength(8);
		expect(summary.modalityCounts.photograph).toBe(1);
		expect(summary.modalityCounts.spatial_capture).toBe(1);
		expect(summary.steps.find((s) => s.id === 'case')?.status).toBe('ready');
		expect(summary.steps.find((s) => s.id === 'analyze')?.status).toBe('active');
		expect(summary.steps.find((s) => s.id === 'reconstruct')?.status).toBe('gated');
		expect(summary.steps.find((s) => s.id === 'save')?.status).toBe('gated');
		expect(summary.steps.find((s) => s.id === 'export')?.status).toBe('partial');
		expect(summary.readyOrActiveCount).toBe(5);
	});
});
