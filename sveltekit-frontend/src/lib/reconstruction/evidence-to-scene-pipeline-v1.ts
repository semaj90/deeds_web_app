/**
 * Unified 8-step Evidence-to-Reconstruction pipeline contract & 4-identity scene-object schema (v1).
 *
 * Pure TypeScript + Zod. Reuses existing Parent Atlas `pa:*` taxonomy IDs and existing server-loaded
 * case data without creating new DB tables or claiming unproven steps are complete.
 */
import { z } from 'zod';

export const EVIDENCE_TO_SCENE_PIPELINE_REVISION_V1 = 'atlas.evidence-to-scene-pipeline.v1' as const;

export type EvidenceModalityV1 =
	| 'photograph'
	| 'video'
	| 'audio'
	| 'spatial_capture'
	| 'mesh_asset'
	| 'document'
	| 'measurement'
	| 'unknown';

export interface ModalityPipelineSpecV1 {
	readonly modality: EvidenceModalityV1;
	readonly label: string;
	readonly processingOwner: string;
	readonly outputArtifact: string;
}

export const EVIDENCE_MODALITY_PIPELINES_V1: Readonly<Record<EvidenceModalityV1, ModalityPipelineSpecV1>> = {
	photograph: {
		modality: 'photograph',
		label: 'Photograph',
		processingOwner: 'SAM 2 + Depth Anything V2 + masked_relief_glb_v1',
		outputArtifact: '2.5D relief or textured GLB'
	},
	video: {
		modality: 'video',
		label: 'Video',
		processingOwner: 'FFmpeg + frame sampling + tracking + motion splines',
		outputArtifact: 'Keyframes, camera & object trajectories'
	},
	audio: {
		modality: 'audio',
		label: 'Audio',
		processingOwner: 'Whisper / transcript alignment + audio track digest',
		outputArtifact: 'Timestamped dialogue & audio tracks'
	},
	spatial_capture: {
		modality: 'spatial_capture',
		label: 'Spatial capture',
		processingOwner: 'spz-loader / spz-decode-core + RUB alignment + BSP',
		outputArtifact: 'Aligned 3D Gaussian splat / environment'
	},
	mesh_asset: {
		modality: 'mesh_asset',
		label: '3D mesh',
		processingOwner: 'GLTFLoader + KTX2Loader + multi-BVH',
		outputArtifact: 'Validated selectable scene object'
	},
	document: {
		modality: 'document',
		label: 'Document',
		processingOwner: 'OCR/text extract + EG2 + ParadeDB BM25 + ontology',
		outputArtifact: 'Reviewable cited observations'
	},
	measurement: {
		modality: 'measurement',
		label: 'Measurement',
		processingOwner: 'Unit normalization + camera/scene calibration',
		outputArtifact: 'Spatial scale constraints'
	},
	unknown: {
		modality: 'unknown',
		label: 'Other',
		processingOwner: 'Manual review required',
		outputArtifact: 'Unclassified exhibit reference'
	}
};

export function classifyEvidenceModalityV1(input: {
	mimeType?: string | null;
	title?: string | null;
}): EvidenceModalityV1 {
	const mime = (input.mimeType ?? '').toLowerCase().trim();
	const name = (input.title ?? '').toLowerCase().trim();

	if (/\.(spz|ply|sog)(\?|$)/.test(name) || mime.includes('spz') || mime.includes('ply')) {
		return 'spatial_capture';
	}
	if (/\.(glb|gltf|obj|fbx)(\?|$)/.test(name) || mime.includes('gltf') || mime.includes('model/')) {
		return 'mesh_asset';
	}
	if (mime.startsWith('image/') || /\.(png|jpe?g|webp|tiff?|bmp|heic)(\?|$)/.test(name)) {
		return 'photograph';
	}
	if (mime.startsWith('video/') || /\.(mp4|mov|mkv|webm|avi)(\?|$)/.test(name)) {
		return 'video';
	}
	if (mime.startsWith('audio/') || /\.(wav|mp3|m4a|aac|flac|ogg|opus)(\?|$)/.test(name)) {
		return 'audio';
	}
	if (/\.(geojson|csv|json)(\?|$)/.test(name) && /(measure|calib|scale|survey)/.test(name)) {
		return 'measurement';
	}
	if (
		mime === 'application/pdf' ||
		mime.startsWith('text/') ||
		mime.includes('wordprocessingml') ||
		/\.(pdf|txt|md|docx?|rtf)(\?|$)/.test(name)
	) {
		return 'document';
	}
	return 'unknown';
}

export const PROVENANCE_CLASSES_V1 = ['observed', 'measured', 'inferred', 'illustrative'] as const;
export type ProvenanceClassV1 = (typeof PROVENANCE_CLASSES_V1)[number];

/**
 * 4-identity scene object contract binding every reconstructed object to:
 * - semanticIdentity (existing `pa:*` Parent Atlas concept)
 * - geometryIdentity (representation + optional revisioned artifact digest)
 * - spatialIdentity (explicit coordinate frame, coordinates, optional BVH anchor)
 * - provenance (observed | measured | inferred | illustrative)
 */
export const sceneObjectFourIdentitySchemaV1 = z
	.object({
		schema: z.literal('atlas.scene-object-identity.v1'),
		objectId: z.string().min(1).max(128),
		semanticIdentity: z
			.object({
				conceptId: z.string().regex(/^pa:[a-z0-9._/-]{1,96}$/),
				taxonomyRevision: z.string().min(1).max(64).default('scene-ontology-catalog-v1')
			})
			.strict(),
		geometryIdentity: z
			.object({
				representation: z.enum(['mesh', 'splat', 'relief', 'procedural', 'marker', 'volume']),
				assetId: z.string().min(1).max(128).optional(),
				artifactSha256: z.string().regex(/^sha256:[0-9a-f]{64}$/).optional()
			})
			.strict(),
		spatialIdentity: z
			.object({
				coordinateFrame: z.enum(['GLTF_Y_UP_METERS', 'SPZ_RUB', 'CAMERA_LOCAL_UNSCALED']),
				position: z.tuple([z.number().finite(), z.number().finite(), z.number().finite()]),
				bvhAnchorId: z.string().min(1).max(128).optional()
			})
			.strict(),
		provenance: z.enum(PROVENANCE_CLASSES_V1),
		calibrationRef: z.string().min(1).max(128).optional(),
		sourceEvidenceIds: z.array(z.string().uuid()).max(64).default([]),
		canonicalAuthority: z.boolean().default(false)
	})
	.strict()
	.superRefine((value, ctx) => {
		if (value.provenance === 'measured' && !value.calibrationRef) {
			ctx.addIssue({
				code: 'custom',
				path: ['calibrationRef'],
				message: 'Measured provenance requires an explicit calibrationRef'
			});
		}
		if (value.provenance === 'observed' && value.sourceEvidenceIds.length === 0) {
			ctx.addIssue({
				code: 'custom',
				path: ['sourceEvidenceIds'],
				message: 'Observed provenance requires at least one authorized sourceEvidenceId'
			});
		}
		if ((value.provenance === 'inferred' || value.provenance === 'illustrative') && value.canonicalAuthority) {
			ctx.addIssue({
				code: 'custom',
				path: ['canonicalAuthority'],
				message: 'Inferred or illustrative scene objects cannot claim canonicalAuthority'
			});
		}
	});

export type SceneObjectFourIdentityV1 = z.infer<typeof sceneObjectFourIdentitySchemaV1>;

export type PipelineStepStatusV1 = 'ready' | 'active' | 'partial' | 'gated' | 'missing';

export interface PipelineStepViewV1 {
	readonly stepNumber: number;
	readonly id:
		| 'case'
		| 'upload'
		| 'analyze'
		| 'reconstruct'
		| 'edit'
		| 'insights'
		| 'save'
		| 'export';
	readonly title: string;
	readonly status: PipelineStepStatusV1;
	readonly detail: string;
	readonly href: string | null;
}

export interface CasePipelineInputV1 {
	readonly caseId: string;
	readonly availableEvidence: ReadonlyArray<{
		readonly id: string;
		readonly title?: string | null;
		readonly mimeType?: string | null;
	}>;
	readonly activeEvidenceJobCount: number;
	readonly totalProcessingJobCount: number;
	readonly markerCount: number;
	readonly assetCount: number;
	readonly savedSceneCount: number;
	readonly facetCount: number;
	readonly scenePersistenceEnabled: boolean;
	readonly sceneGenerationJobsEnabled: boolean;
	readonly latestExportStatus: string | null;
	readonly loadError: string | null;
}

export interface CasePipelineSummaryV1 {
	readonly revision: typeof EVIDENCE_TO_SCENE_PIPELINE_REVISION_V1;
	readonly steps: readonly PipelineStepViewV1[];
	readonly modalityCounts: Readonly<Record<EvidenceModalityV1, number>>;
	readonly readyOrActiveCount: number;
}

export function evaluateCaseReconstructionPipelineV1(
	input: CasePipelineInputV1
): CasePipelineSummaryV1 {
	const encodedCaseId = encodeURIComponent(input.caseId);
	const modalityCounts: Record<EvidenceModalityV1, number> = {
		photograph: 0,
		video: 0,
		audio: 0,
		spatial_capture: 0,
		mesh_asset: 0,
		document: 0,
		measurement: 0,
		unknown: 0
	};
	for (const item of input.availableEvidence) {
		modalityCounts[classifyEvidenceModalityV1(item)] += 1;
	}

	const evCount = input.availableEvidence.length;
	const hasScenes = input.savedSceneCount > 0;
	const hasMarkersOrAssets = input.markerCount > 0 || input.assetCount > 0;
	const hasExport = Boolean(input.latestExportStatus && input.latestExportStatus !== 'NONE');

	const steps: PipelineStepViewV1[] = [
		{
			stepNumber: 1,
			id: 'case',
			title: 'Open case',
			status: input.loadError ? 'partial' : 'ready',
			detail: input.loadError ? 'Case load error — retry' : 'Authorized workspace',
			href: `/cases/${encodedCaseId}/crime-scene`
		},
		{
			stepNumber: 2,
			id: 'upload',
			title: 'Upload evidence',
			status: evCount > 0 ? 'ready' : 'missing',
			detail: evCount > 0 ? `${evCount} exhibit${evCount === 1 ? '' : 's'} linked` : 'No exhibits yet',
			href: `/cases/${encodedCaseId}/evidence/upload`
		},
		{
			stepNumber: 3,
			id: 'analyze',
			title: 'Analyze evidence',
			status:
				input.activeEvidenceJobCount > 0
					? 'active'
					: input.totalProcessingJobCount > 0
						? 'partial'
						: evCount > 0
							? 'partial'
							: 'missing',
			detail:
				input.activeEvidenceJobCount > 0
					? `${input.activeEvidenceJobCount} job${input.activeEvidenceJobCount === 1 ? '' : 's'} running`
					: input.totalProcessingJobCount > 0
						? `${input.totalProcessingJobCount} job record${input.totalProcessingJobCount === 1 ? '' : 's'}`
						: 'No active jobs',
			href: `/cases/${encodedCaseId}/board`
		},
		{
			stepNumber: 4,
			id: 'reconstruct',
			title: 'Generate scene',
			status: hasScenes
				? 'ready'
				: input.sceneGenerationJobsEnabled
					? 'partial'
					: 'gated',
			detail: hasScenes
				? `${input.savedSceneCount} scene draft${input.savedSceneCount === 1 ? '' : 's'}`
				: input.sceneGenerationJobsEnabled
					? 'Jobs enabled · ready'
					: 'Draft preview only (jobs off)',
			href: '#scene-builder-title'
		},
		{
			stepNumber: 5,
			id: 'edit',
			title: 'Edit 3D scene',
			status: hasMarkersOrAssets ? 'ready' : 'partial',
			detail: `${input.markerCount} marker${input.markerCount === 1 ? '' : 's'} · ${input.assetCount} asset${input.assetCount === 1 ? '' : 's'}`,
			href: `/cases/${encodedCaseId}/board?view=detective`
		},
		{
			stepNumber: 6,
			id: 'insights',
			title: 'Review AI insights',
			status: input.facetCount > 0 ? 'ready' : 'partial',
			detail: input.facetCount > 0 ? `${input.facetCount} facet group${input.facetCount === 1 ? '' : 's'}` : 'Assistant available',
			href: '#saved-storybook-chapter'
		},
		{
			stepNumber: 7,
			id: 'save',
			title: 'Save revision',
			status: !input.scenePersistenceEnabled
				? 'gated'
				: hasScenes
					? 'ready'
					: 'partial',
			detail: !input.scenePersistenceEnabled
				? 'Persistence gate off'
				: hasScenes
					? `${input.savedSceneCount} saved revision${input.savedSceneCount === 1 ? '' : 's'}`
					: 'Gate on · unsaved',
			href: '#scene-builder-title'
		},
		{
			stepNumber: 8,
			id: 'export',
			title: 'Reopen & export',
			status: hasExport ? 'ready' : 'partial',
			detail: hasExport ? `Export: ${input.latestExportStatus}` : 'No export yet',
			href: hasScenes ? '#saved-storybook-chapter' : '#scene-builder-title'
		}
	];

	const readyOrActiveCount = steps.filter((s) => s.status === 'ready' || s.status === 'active').length;
	return {
		revision: EVIDENCE_TO_SCENE_PIPELINE_REVISION_V1,
		steps,
		modalityCounts,
		readyOrActiveCount
	};
}
