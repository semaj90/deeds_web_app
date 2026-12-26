/**
 * RLM-01 — versioned, bounded JSON contract for scene-cell proposals. Pure: no I/O, no model call.
 *
 * The request is built by the server from authorized, revision-bound observations. The response is a
 * proposal only: it carries no coordinates, roles or identities (`.strict()` rejects them). A
 * deterministic validator (scene-cell-review-v1) and a reviewer gate decide admission.
 */
import { z } from 'zod';
import {
	SCENE_PRIMITIVE_KINDS_V1,
	PRIMITIVE_DETAIL_LEVELS_V1,
	SCENE_PRIMITIVE_REGISTRY_REVISION_V1,
} from '$lib/splat/scene-primitive-registry-v1.js';

export const SCENE_CELL_REQUEST_SCHEMA_V1 = 'atlas.scene-cell-request.v1' as const;
export const SCENE_CELL_RESPONSE_SCHEMA_V1 = 'atlas.scene-cell-response.v1' as const;
export const SCENE_CELL_PROMPT_REVISION_V1 = 'atlas.scene-cell-prompt.v1' as const;
export const SCENE_CELL_ILLUSTRATIVE_LABEL_V1 = 'ILLUSTRATIVE_HYPOTHESIS' as const;
export const SCENE_CELL_LIMITS_V1 = Object.freeze({
	maxObservations: 64,
	maxTriangleBudget: 100_000,
	maxResponseChars: 65_536,
	maxPasses: 2,
});

export type PointV1 = [number, number];
export type BoxXyxyV1 = [number, number, number, number];

const finite = z.number().finite();
// Tuples are typed explicitly: some checkers infer Zod tuple elements as optional.
export const pointSchemaV1 = z.tuple([finite, finite]) as unknown as z.ZodType<PointV1>;
export const boxSchemaV1 = z.tuple([finite, finite, finite, finite]) as unknown as z.ZodType<BoxXyxyV1>;

const sha256 = z.string().regex(/^sha256:[a-f0-9]{64}$/);
const id = z.string().min(1).max(160).regex(/^[A-Za-z0-9._:/-]+$/);
const dimension = z.number().int().min(1).max(32768);

export const sceneCellObservationSchemaV1 = z
	.object({
		observationId: id,
		evidenceId: z.string().uuid(),
		sourceRevision: sha256,
		analysisRevision: id,
		frameIndex: z.number().int().nonnegative(),
		framePtsUs: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
		imageWidth: dimension,
		imageHeight: dimension,
		/** Detector class text. It is untrusted evidence data, never an instruction. */
		label: z.string().min(1).max(120),
		bboxXYXY: boxSchemaV1,
		maskRef: id.nullable(),
		/** Explicit ground-contact pixel. A box centre is not a ground point. */
		groundContactPx: pointSchemaV1.nullable(),
		/** 'unknown' when no occlusion model ran; never defaulted to 'none'. */
		occlusion: z.enum(['none', 'partial', 'full', 'unknown']),
		depthType: z.enum(['relative_monocular', 'metric']).nullable(),
		confidence: z.number().min(0).max(1),
		provenance: z.object({ producer: id, modelRevision: id, artifactSha256: sha256 }).strict(),
	})
	.strict();
export type SceneCellObservationV1 = z.infer<typeof sceneCellObservationSchemaV1>;

export const sceneCellRequestSchemaV1 = z
	.object({
		schema: z.literal(SCENE_CELL_REQUEST_SCHEMA_V1),
		promptRevision: z.literal(SCENE_CELL_PROMPT_REVISION_V1),
		caseId: z.string().uuid(),
		evidenceId: z.string().uuid(),
		sourceRevision: sha256,
		analysisRevision: id,
		frame: z.object({ widthPx: dimension, heightPx: dimension }).strict(),
		/** Image-space grid. Accepted by the server; never chosen by the model. */
		grid: z.object({ revision: id, originPx: pointSchemaV1, cellSizePx: finite.positive() }).strict(),
		primitives: z
			.object({
				registryRevision: z.literal(SCENE_PRIMITIVE_REGISTRY_REVISION_V1),
				detail: z.enum(PRIMITIVE_DETAIL_LEVELS_V1),
				allowedPrimitiveIds: z.array(z.enum(SCENE_PRIMITIVE_KINDS_V1)).min(1).max(SCENE_PRIMITIVE_KINDS_V1.length),
				triangleBudget: z.number().int().positive().max(SCENE_CELL_LIMITS_V1.maxTriangleBudget),
			})
			.strict(),
		observations: z.array(sceneCellObservationSchemaV1).max(SCENE_CELL_LIMITS_V1.maxObservations),
		/** Null means no accepted calibration: image-space cells only. */
		calibration: z
			.object({
				calibrationRevisionId: id,
				calibration: z.unknown(),
				decision: z.unknown(),
				groundGrid: z.object({ revision: id, originM: pointSchemaV1, cellSizeM: finite.positive() }).strict(),
			})
			.strict()
			.nullable(),
		sceneTransform: z
			.object({ revision: id, originM: pointSchemaV1, yawRadians: finite, unitsPerMetre: finite.positive() })
			.strict()
			.nullable(),
	})
	.strict();
export type SceneCellRequestV1 = z.infer<typeof sceneCellRequestSchemaV1>;

export const sceneCellProposalSchemaV1 = z
	.object({
		observationId: id,
		evidenceId: z.string().uuid(),
		sourceRevision: sha256,
		analysisRevision: id,
		framePtsUs: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
		bboxXYXY: boxSchemaV1,
		maskRef: id.nullable(),
		primitiveId: z.string().min(1).max(64),
		uncertainty: z.number().min(0).max(1),
		uncertaintyNote: z.string().max(240),
		label: z.literal(SCENE_CELL_ILLUSTRATIVE_LABEL_V1),
	})
	.strict();
export type SceneCellProposalV1 = z.infer<typeof sceneCellProposalSchemaV1>;

export const sceneCellResponseSchemaV1 = z
	.object({
		schema: z.literal(SCENE_CELL_RESPONSE_SCHEMA_V1),
		status: z.enum(['PROPOSED', 'ABSTAIN']),
		abstainReasons: z.array(z.string().min(1).max(160)).max(16),
		proposals: z.array(sceneCellProposalSchemaV1).max(SCENE_CELL_LIMITS_V1.maxObservations),
	})
	.strict()
	.superRefine((response, ctx) => {
		if (response.status === 'ABSTAIN' && response.proposals.length > 0) {
			ctx.addIssue({ code: 'custom', path: ['proposals'], message: 'ABSTAIN_MUST_NOT_PROPOSE' });
		}
		if (response.status === 'ABSTAIN' && response.abstainReasons.length === 0) {
			ctx.addIssue({ code: 'custom', path: ['abstainReasons'], message: 'ABSTAIN_REQUIRES_REASON' });
		}
		if (response.status === 'PROPOSED' && response.proposals.length === 0) {
			ctx.addIssue({ code: 'custom', path: ['proposals'], message: 'PROPOSED_REQUIRES_PROPOSAL' });
		}
	});
export type SceneCellResponseV1 = z.infer<typeof sceneCellResponseSchemaV1>;
