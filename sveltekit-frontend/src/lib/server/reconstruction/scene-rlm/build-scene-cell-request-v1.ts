/**
 * RLM-01 — build a scene-cell request from one analyzed video frame. Pure: the caller supplies an
 * authorized evidence row. Detections without a full revision and artifact binding fail closed.
 *
 * Only image-space cells are possible here: no calibration, mask, ground contact or depth is claimed.
 */
import { formatEvidenceSourceRevisionV1 } from '../../evidence-source-revision-v1.js';
import {
	SCENE_PRIMITIVE_KINDS_V1,
	SCENE_PRIMITIVE_REGISTRY_REVISION_V1,
} from '$lib/splat/scene-primitive-registry-v1.js';
import {
	SCENE_CELL_LIMITS_V1,
	SCENE_CELL_PROMPT_REVISION_V1,
	SCENE_CELL_REQUEST_SCHEMA_V1,
	sceneCellRequestSchemaV1,
	type SceneCellRequestV1,
} from './scene-cell-contract-v1.js';

export const SCENE_CELL_IMAGE_GRID_REVISION_V1 = 'atlas.scene-cell-image-grid.64px.v1' as const;
const TRIANGLE_BUDGET = 4_000;

export type SceneCellSourceRowV1 = { caseId: string; evidenceId: string; hash: string | null; aiAnalysis: unknown };
export type SceneCellRequestBuildV1 =
	| { ok: true; request: SceneCellRequestV1 }
	| { ok: false; reason: 'NO_CURRENT_ANALYSIS' | 'FRAME_NOT_FOUND' | 'NO_DETECTIONS' | 'TOO_MANY_DETECTIONS' | 'OBSERVATION_NOT_QUALIFIED' };

function record(value: unknown): Record<string, unknown> {
	let parsed = value;
	if (typeof value === 'string') {
		try { parsed = JSON.parse(value); } catch { return {}; }
	}
	return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
}

export function buildSceneCellRequestV1(row: SceneCellSourceRowV1, frameIndex: number): SceneCellRequestBuildV1 {
	const video = record(record(row.aiAnalysis).videoAnalysis);
	const sourceRevision = row.hash ? formatEvidenceSourceRevisionV1(row.hash) : null;
	const analysisRevision = video.analysisRevision;
	if (
		video.schema !== 'atlas.video-analysis.v1' || !sourceRevision || video.sourceRevision !== sourceRevision ||
		typeof analysisRevision !== 'string' || !Array.isArray(video.frames)
	) return { ok: false, reason: 'NO_CURRENT_ANALYSIS' };

	const frame = record(video.frames[frameIndex]);
	if (frame.sourceRevision !== sourceRevision || frame.analysisRevision !== analysisRevision) {
		return { ok: false, reason: 'FRAME_NOT_FOUND' };
	}
	const detections = Array.isArray(frame.objects) ? frame.objects.map(record) : [];
	if (!detections.length) return { ok: false, reason: 'NO_DETECTIONS' };
	if (detections.length > SCENE_CELL_LIMITS_V1.maxObservations) return { ok: false, reason: 'TOO_MANY_DETECTIONS' };

	const parsed = sceneCellRequestSchemaV1.safeParse({
		schema: SCENE_CELL_REQUEST_SCHEMA_V1,
		promptRevision: SCENE_CELL_PROMPT_REVISION_V1,
		caseId: row.caseId,
		evidenceId: row.evidenceId,
		sourceRevision,
		analysisRevision,
		frame: { widthPx: frame.width, heightPx: frame.height },
		grid: { revision: SCENE_CELL_IMAGE_GRID_REVISION_V1, originPx: [0, 0], cellSizePx: 64 },
		primitives: {
			registryRevision: SCENE_PRIMITIVE_REGISTRY_REVISION_V1,
			detail: 'retro',
			allowedPrimitiveIds: [...SCENE_PRIMITIVE_KINDS_V1],
			triangleBudget: TRIANGLE_BUDGET,
		},
		observations: detections.map((detection, index) => ({
			observationId: `frame-${frameIndex}:detection-${index}`,
			evidenceId: row.evidenceId,
			sourceRevision,
			analysisRevision,
			frameIndex,
			// Sample time recorded by the analysis worker; not a verified container PTS.
			framePtsUs: typeof frame.timestampMs === 'number' ? Math.round(frame.timestampMs * 1000) : null,
			imageWidth: frame.width,
			imageHeight: frame.height,
			label: detection.label,
			bboxXYXY: detection.bbox,
			maskRef: null,
			groundContactPx: null,
			occlusion: 'unknown',
			depthType: null,
			confidence: detection.confidence,
			provenance: {
				producer: 'video-analysis-v1',
				modelRevision: frame.modelRevision,
				artifactSha256: record(frame.artifact).sha256,
			},
		})),
		calibration: null,
		sceneTransform: null,
	});
	return parsed.success ? { ok: true, request: parsed.data } : { ok: false, reason: 'OBSERVATION_NOT_QUALIFIED' };
}
