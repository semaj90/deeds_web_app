import { z } from 'zod';
import { calibrate, calibrateSimilarity3d, CALIBRATION_CHECK_RULE_V1, SPLAT_CALIBRATION_V2, type CalibrationAnchor } from './calibration.js';
import { generatedSceneAssetProvenanceV1Schema } from './generated-scene-asset-provenance-v1.js';
import { storybookVideoChapterV1Schema } from '$lib/shared/storybook-video-chapter-v1.js';
import { storybookImageChapterV1Schema } from '$lib/shared/storybook-image-chapter-v1.js';
import { scenePreviewDraftV1Schema } from '$lib/reconstruction/scene-preview-draft-v1.js';
import { applyScenePolygonEditV1, collectSceneReviewedPolygonsV1, matchesSceneContourBindingV1 } from '$lib/reconstruction/scene-reviewed-polygons-v1.js';
import { sceneLinkedTupleV1Schema, validateSceneOntologyGraphV1 } from '$lib/reconstruction/scene-ontology-bridge-v1.js';
import { sceneGeometryRecipeV1Schema, sceneObjectInstanceV1Schema } from '$lib/reconstruction/scene-object-contract-v1.js';
import { sceneCutscenesV1Schema } from '$lib/reconstruction/scene-cutscenes-v1.js';
import { sceneDynamicsV1Schema, sceneDynamicsObjectRefsV1 } from '$lib/reconstruction/scene-dynamics-v1.js';

const finite = z.number().finite();
const digest = z.string().regex(/^[a-f0-9]{64}$/i, 'Expected SHA-256 hex');
const sourceRevision = z.string().regex(/^sha256:[a-f0-9]{64}$/, 'Expected canonical source revision');
const sceneClockV1Schema = z.object({
	clockId: z.string().min(1).max(128),
	timeBasis: z.enum(['SOURCE_WALL_CLOCK', 'MEDIA_ELAPSED', 'SCENE_RELATIVE']),
	uncertaintyMs: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)
}).strict();
export const SPZ_DECODER_REVISION_V1 = 'spz-v4-decoder-core-v1';
export const SPZ_GAUSSIAN_REPRESENTATION_REVISION_V1 = 'three-gaussian-splat-v1';
export const DERIVED_SCENE_ASSET_BYTE_BUDGET = 8 * 1024 * 1024;

export function createSceneQualityReceiptV1(input: { derivedAssetBytes: number; triangleCount: number; textureBytes?: number | null }) {
	const derivedAssetBytes = z.number().int().nonnegative().parse(input.derivedAssetBytes);
	return {
		triangleBudget: 100_000,
		triangleCount: z.number().int().nonnegative().parse(input.triangleCount),
		textureBytes: input.textureBytes ?? null,
		derivedAssetBytes,
		derivedAssetByteBudget: DERIVED_SCENE_ASSET_BYTE_BUDGET,
		derivedAssetByteStatus: derivedAssetBytes <= DERIVED_SCENE_ASSET_BYTE_BUDGET ? 'WITHIN_BUDGET' as const : 'BUDGET_NOT_MET' as const,
		status: 'NOT_ASSESSED' as const
	};
}

export const sceneTransformV1Schema = z.object({
	translation: z.tuple([finite, finite, finite]),
	rotationXyzw: z.tuple([finite, finite, finite, finite]),
	scale: z.tuple([finite.positive(), finite.positive(), finite.positive()])
}).strict().superRefine((transform, context) => {
	const [x, y, z, w] = transform.rotationXyzw;
	const length = Math.hypot(x, y, z, w);
	if (Math.abs(length - 1) > 0.01) context.addIssue({ code: 'custom', message: 'Quaternion must be normalized', path: ['rotationXyzw'] });
});

export const sceneDocumentObjectV1Schema = z.object({
	objectId: z.string().uuid(),
	parentObjectId: z.string().uuid().nullable(),
	name: z.string().min(1).max(200),
	kind: z.enum(['MESH', 'SPLAT', 'MARKER', 'GROUP']),
	assetSha256: digest.nullable(),
	// Optional additive links keep prior v1 manifest hashes and fixtures readable.
	sourceBindings: z.array(z.object({ evidenceId: z.string().uuid(), sourceRevision }).strict()).max(32).optional(),
	reviewedRecommendations: z.array(z.object({
		recommendationId: z.string().uuid(),
		text: z.string().min(1).max(8_000),
		sourceBindings: z.array(z.object({ evidenceId: z.string().uuid(), sourceRevision }).strict()).min(1).max(32),
		reviewStatus: z.literal('HUMAN_ACCEPTED'),
		acceptedAt: z.string().datetime()
	}).strict()).max(100).optional(),
	transform: sceneTransformV1Schema,
	geometry: z.object({ meshCount: z.number().int().nonnegative(), vertexCount: z.number().int().nonnegative(), triangleCount: z.number().int().nonnegative(), textureCount: z.number().int().nonnegative(), boneCount: z.number().int().nonnegative() }).strict().nullable()
}).strict();

export const surfaceMarkerV1Schema = z.object({
	markerId: z.string().uuid(),
	evidenceId: z.string().uuid(),
	sourceRevision,
	// Optional for legacy compatibility. New editable-scene anchors must state
	// explicitly that they are analyst hypotheses on reconstruction geometry.
	anchorKind: z.literal('MESH_SURFACE_HYPOTHESIS').optional(),
	meshObjectId: z.string().uuid(),
	meshAssetSha256: digest,
	triangleIndex: z.number().int().nonnegative(),
	/** Weights for the triangle's A/B/C vertices in the mesh's local geometry. */
	barycentric: z.tuple([finite, finite, finite]),
	label: z.string().min(1).max(200)
}).strict().superRefine((marker, context) => {
	const weights = marker.barycentric as [number, number, number];
	if (weights.some((weight) => weight < -0.001 || weight > 1.001) || Math.abs(weights[0] + weights[1] + weights[2] - 1) > 0.001) {
		context.addIssue({ code: 'custom', message: 'Barycentric weights must be within the triangle and sum to one', path: ['barycentric'] });
	}
});

const calibrationAnchorV1Schema = z.object({
	id: z.string().min(1).max(100),
	splat: z.tuple([finite, finite, finite]),
	worldM: z.tuple([finite, finite, finite])
}).strict();

const calibrationTransformV1Schema = z.object({
	scale: finite.positive(),
	yawRad: finite,
	translation: z.tuple([finite, finite, finite])
}).strict();

export const sceneCalibrationV1Schema = z.object({
	sourceSha256: digest,
	sourceCoordinateSystem: z.literal('RUB'),
	targetCoordinateSystem: z.literal('GLTF_Y_UP_METERS'),
	anchors: z.array(calibrationAnchorV1Schema).min(3).max(16),
	toleranceM: finite.positive().max(0.5),
	transform: calibrationTransformV1Schema,
	maxResidualM: finite.nonnegative(),
	// Optional to preserve hashes of existing v1 manifests.
	checkRule: z.literal(CALIBRATION_CHECK_RULE_V1).optional(),
	residualsM: z.array(z.object({ id: z.string().min(1).max(100), residualM: finite.nonnegative() }).strict()).max(16).optional()
}).strict().superRefine((calibration, context) => {
	const ids = new Set<string>();
	for (const [index, anchor] of calibration.anchors.entries()) {
		if (ids.has(anchor.id)) context.addIssue({ code: 'custom', message: 'Calibration anchor IDs must be unique', path: ['anchors', index, 'id'] });
		ids.add(anchor.id);
	}
	try {
		const result = calibrate(calibration.anchors as unknown as CalibrationAnchor[], calibration.toleranceM, {
			requireSeparatedChecks: calibration.checkRule === CALIBRATION_CHECK_RULE_V1
		});
		const actual = result.transform;
		const targetTrans = calibration.transform.translation as readonly number[];
		const valuesMatch = Math.abs(actual.scale - calibration.transform.scale) <= 1e-8
			&& Math.abs(actual.yawRad - calibration.transform.yawRad) <= 1e-8
			&& actual.translation.every((value, index) => {
				const expected = targetTrans[index] ?? 0;
				return Math.abs(value - expected) <= 1e-8;
			});
		if (!valuesMatch) context.addIssue({ code: 'custom', message: 'Calibration transform must match the anchor-derived transform', path: ['transform'] });
		if (result.failureReason === 'RESIDUAL_EXCEEDS_TOLERANCE') context.addIssue({ code: 'custom', message: 'Calibration anchor residual exceeds tolerance', path: ['toleranceM'] });
		if (result.failureReason === 'NO_INDEPENDENT_CHECK_ANCHOR') context.addIssue({ code: 'custom', message: 'Calibration needs an independent check anchor', path: ['anchors'] });
		if (calibration.residualsM && (calibration.residualsM.length !== result.residualsM.length
			|| result.residualsM.some((expected, index) => calibration.residualsM?.[index]?.id !== expected.id
				|| Math.abs((calibration.residualsM?.[index]?.residualM ?? Number.NaN) - expected.residualM) > 1e-8))) {
			context.addIssue({ code: 'custom', message: 'Calibration per-anchor residuals must match recomputed anchors', path: ['residualsM'] });
		}
		if (Math.abs(result.maxResidualM - calibration.maxResidualM) > 1e-8) context.addIssue({ code: 'custom', message: 'Calibration residual receipt must match recomputed anchors', path: ['maxResidualM'] });
	} catch {
		context.addIssue({ code: 'custom', message: 'Calibration anchors do not define a valid transform', path: ['anchors'] });
	}
});

const calibrationResidualV2Schema = z.object({
	id: z.string().min(1).max(100),
	role: z.enum(['fit', 'check']),
	residualM: finite.nonnegative()
}).strict();

/**
 * Full-rotation splat calibration. Derived and demonstrative: it positions the decoded splat for
 * display and changes no evidence or splat bytes. The stored values must match a recomputation.
 */
export const sceneCalibrationV2Schema = z.object({
	contractVersion: z.literal(SPLAT_CALIBRATION_V2),
	sourceSha256: digest,
	sourceCoordinateSystem: z.literal('RUB'),
	targetCoordinateSystem: z.literal('GLTF_Y_UP_METERS'),
	fitAnchors: z.array(calibrationAnchorV1Schema).min(3).max(16),
	checkAnchors: z.array(calibrationAnchorV1Schema).min(1).max(16),
	toleranceM: finite.positive().max(0.5),
	transform: z.object({
		scale: finite.positive(),
		/** Quaternion [x, y, z, w]. */
		rotation: z.tuple([finite, finite, finite, finite]),
		translation: z.tuple([finite, finite, finite])
	}).strict(),
	residualsM: z.array(calibrationResidualV2Schema).max(32),
	maxResidualM: finite.nonnegative(),
	rmsResidualM: finite.nonnegative()
}).strict().superRefine((calibration, context) => {
	const close = (a: number, b: number) => Math.abs(a - b) <= 1e-8;
	try {
		const result = calibrateSimilarity3d(
			calibration.fitAnchors as unknown as CalibrationAnchor[],
			calibration.checkAnchors as unknown as CalibrationAnchor[],
			calibration.toleranceM
		);
		const actual = result.transform;
		const rotation = calibration.transform.rotation as readonly number[];
		const translation = calibration.transform.translation as readonly number[];
		// q and -q are the same rotation.
		const sameRotation = [1, -1].some((sign) => actual.rotation.every((value, index) => close(sign * value, rotation[index])));
		if (!close(actual.scale, calibration.transform.scale) || !sameRotation
			|| !actual.translation.every((value, index) => close(value, translation[index]))) {
			context.addIssue({ code: 'custom', message: 'Calibration transform must match the anchor-derived transform', path: ['transform'] });
		}
		if (result.failureReason === 'RESIDUAL_EXCEEDS_TOLERANCE') context.addIssue({ code: 'custom', message: 'Calibration anchor residual exceeds tolerance', path: ['toleranceM'] });
		if (result.failureReason === 'NO_INDEPENDENT_CHECK_ANCHOR') context.addIssue({ code: 'custom', message: 'Calibration needs an independent check anchor', path: ['checkAnchors'] });
		if (calibration.residualsM.length !== result.residualsM.length
			|| result.residualsM.some((expected, index) => {
				const stored = calibration.residualsM[index];
				return stored?.id !== expected.id || stored.role !== expected.role || !close(stored.residualM, expected.residualM);
			})) {
			context.addIssue({ code: 'custom', message: 'Calibration per-anchor residuals must match recomputed anchors', path: ['residualsM'] });
		}
		if (!close(result.maxResidualM, calibration.maxResidualM) || !close(result.rmsResidualM, calibration.rmsResidualM)) {
			context.addIssue({ code: 'custom', message: 'Calibration residual receipt must match recomputed anchors', path: ['maxResidualM'] });
		}
	} catch (cause) {
		const reason = cause instanceof Error ? cause.message : 'CALIBRATION_FAILED';
		context.addIssue({ code: 'custom', message: `Calibration anchors do not define a valid transform: ${reason}`, path: ['fitAnchors'] });
	}
});

/** A reviewed source-time event attached to a scene timeline; it does not assert a 3D position. */
export const sceneVideoEventBindingV1Schema = z.object({
	evidenceId: z.string().uuid(),
	sourceRevision,
	analysisRevision: z.string().min(1).max(256),
	eventId: z.string().uuid(),
	startMs: z.number().int().nonnegative(),
	endMs: z.number().int().positive(),
	reviewState: z.literal('APPROVED_FOR_SCENE_PROPOSAL'),
	// Optional for older revisions. Event-bound cues require this explicit clock metadata.
	sourceClock: sceneClockV1Schema.optional(),
	chapter: storybookVideoChapterV1Schema.optional(),
}).strict().superRefine((binding, context) => {
	if (binding.endMs <= binding.startMs) {
		context.addIssue({ code: 'custom', message: 'Scene event interval must be positive', path: ['endMs'] });
	}
});

/**
 * A revision-pinned visual cue bound to one clock lane and one or more existing
 * scene objects. AUTHORING cues are evidence-free blockout controls; EVIDENCE
 * cues must point to the approved event binding below. The cue is a rendering
 * instruction, never the canonical event or evidence record.
 */
export const sceneTimelineCueV1Schema = z.object({
	cueId: z.string().uuid(),
	eventId: z.string().uuid(),
	clockId: sceneClockV1Schema.shape.clockId,
	timeBasis: sceneClockV1Schema.shape.timeBasis,
	startMs: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
	endMs: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
	uncertaintyMs: sceneClockV1Schema.shape.uncertaintyMs,
	visualizationStatus: z.literal('UNREVIEWED_ILLUSTRATION'),
	source: z.discriminatedUnion('kind', [
		z.object({ kind: z.literal('AUTHORING') }).strict(),
		z.object({
			kind: z.literal('EVIDENCE'),
			evidenceId: z.string().uuid(),
			sourceRevision,
			analysisRevision: z.string().min(1).max(256)
		}).strict()
	]),
	targets: z.array(z.object({ objectId: z.string().uuid(), role: z.enum(['ACTOR', 'PROP']) }).strict()).min(1).max(256),
	action: z.discriminatedUnion('type', [
		z.object({ type: z.literal('visible_during_interval'), visible: z.boolean() }).strict(),
		z.object({ type: z.literal('move_during_interval'), fromMeters: z.tuple([finite, finite, finite]), toMeters: z.tuple([finite, finite, finite]) }).strict()
	])
}).strict().superRefine((cue, context) => {
	if (cue.endMs <= cue.startMs) context.addIssue({ code: 'custom', message: 'Scene timeline cue interval must be positive', path: ['endMs'] });
	if (cue.source.kind === 'AUTHORING' && cue.timeBasis !== 'SCENE_RELATIVE') {
		context.addIssue({ code: 'custom', message: 'Evidence-free authoring cues must use the scene-relative clock', path: ['timeBasis'] });
	}
	if (cue.source.kind === 'EVIDENCE' && cue.timeBasis === 'SCENE_RELATIVE') {
		context.addIssue({ code: 'custom', message: 'Evidence-backed cues must retain a source clock basis', path: ['timeBasis'] });
	}
	const targetIds = new Set<string>();
	for (const [index, target] of cue.targets.entries()) {
		if (targetIds.has(target.objectId)) context.addIssue({ code: 'custom', message: 'Scene timeline cue targets must be unique', path: ['targets', index, 'objectId'] });
		targetIds.add(target.objectId);
	}
});

/** A reviewed fixed-camera ground-plane trajectory. It is still a proposal, not a 3D body track. */
export const sceneGroundPlaneTrackProposalV1Schema = z.object({
	proposalId: z.string().uuid(),
	evidenceId: z.string().uuid(),
	sourceRevision,
	analysisRevision: z.string().min(1).max(256),
	calibrationRevisionId: z.string().uuid(),
	trackId: z.string().min(1).max(256),
	trackScopeId: z.string().min(1).max(256),
	status: z.literal('REVIEWED_GROUND_PLANE_PROPOSAL'),
	semantics: z.literal('image_to_measured_plane_only_no_height_or_camera_motion_compensation'),
	points: z.array(z.object({
		frameIndex: z.number().int().nonnegative().max(0xffffffff),
		framePtsUs: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
		imagePx: z.tuple([finite, finite]),
		planeM: z.tuple([finite, finite]),
		poseAnnotationRevisionId: z.string().uuid(),
		status: z.literal('REVIEWED_GROUND_PLANE_PROPOSAL')
	}).strict()).min(2).max(4096)
}).strict().superRefine((track, context) => {
	const frames = new Set<string>();
	for (const [index, point] of track.points.entries()) {
		const key = `${point.frameIndex}:${point.framePtsUs}`;
		if (frames.has(key)) context.addIssue({ code: 'custom', message: 'Ground-plane track frame identities must be unique', path: ['points', index] });
		frames.add(key);
	}
});

/** A deterministic, explicitly synthesized GLB animation derived from one reviewed ground-plane path. */
export const sceneAnimationBindingV1Schema = z.object({
	clipId: z.string().uuid(),
	assetId: z.string().uuid(),
	assetSha256: digest,
	assetBytes: z.number().int().positive().max(64 * 1024 * 1024),
	claimKind: z.literal('SYNTHESIZED_ANIMATION'),
	reviewStatus: z.literal('UNREVIEWED_ILLUSTRATION'),
	pathAlgorithm: z.literal('atlas.timed-walk-path.v1'),
	coordinateSpace: z.literal('PREVIEW_LOCAL_Y_UP_METERS'),
	// Optional for older manifests; newly saved animations select an explicit reviewed event.
	eventId: z.string().uuid().optional(),
	proposalId: z.string().uuid(),
	evidenceId: z.string().uuid(),
	sourceRevision,
	analysisRevision: z.string().min(1).max(256),
	calibrationRevisionId: z.string().uuid(),
	startPtsUs: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
	endPtsUs: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
	frameRate: z.number().positive().max(120)
}).strict().superRefine((binding, context) => {
	if (binding.endPtsUs <= binding.startPtsUs) {
		context.addIssue({ code: 'custom', message: 'Synthesized animation interval must be positive', path: ['endPtsUs'] });
	}
});

export function createSceneCalibrationV1(input: {
	sourceSha256: string;
	anchors: readonly CalibrationAnchor[];
	toleranceM: number;
}) {
	const result = calibrate(input.anchors, input.toleranceM);
	if (result.failureReason) throw new Error(`SCENE_CALIBRATION_${result.failureReason}`);
	return sceneCalibrationV1Schema.parse({
		sourceSha256: input.sourceSha256,
		sourceCoordinateSystem: 'RUB',
		targetCoordinateSystem: 'GLTF_Y_UP_METERS',
		anchors: input.anchors,
		toleranceM: input.toleranceM,
		checkRule: CALIBRATION_CHECK_RULE_V1,
		transform: result.transform,
		maxResidualM: result.maxResidualM,
		residualsM: result.residualsM
	});
}
export function createSceneCalibrationV2(input: {
	sourceSha256: string;
	fitAnchors: readonly CalibrationAnchor[];
	checkAnchors: readonly CalibrationAnchor[];
	toleranceM: number;
}) {
	const result = calibrateSimilarity3d(input.fitAnchors, input.checkAnchors, input.toleranceM);
	if (result.failureReason) throw new Error(`SCENE_CALIBRATION_${result.failureReason}`);
	return sceneCalibrationV2Schema.parse({
		contractVersion: SPLAT_CALIBRATION_V2,
		sourceSha256: input.sourceSha256,
		sourceCoordinateSystem: 'RUB',
		targetCoordinateSystem: 'GLTF_Y_UP_METERS',
		fitAnchors: input.fitAnchors,
		checkAnchors: input.checkAnchors,
		toleranceM: input.toleranceM,
		transform: result.transform,
		residualsM: result.residualsM,
		maxResidualM: result.maxResidualM,
		rmsResidualM: result.rmsResidualM
	});
}
export type SurfaceMarkerV1 = {
	markerId: string;
	evidenceId: string;
	sourceRevision: string;
	anchorKind?: 'MESH_SURFACE_HYPOTHESIS';
	meshObjectId: string;
	meshAssetSha256: string;
	triangleIndex: number;
	barycentric: [number, number, number];
	label: string;
};

export type SceneTimelineCueV1 = z.infer<typeof sceneTimelineCueV1Schema>;

export const sceneDocumentV1Schema = z.object({
	schema: z.literal('parent-atlas.scene-document.v1'),
	sceneId: z.string().uuid(),
	caseId: z.string().uuid().nullable(),
	status: z.enum(['FIXTURE', 'HYPOTHESIS', 'MEASURED']),
	// Additive classification keeps old v1 manifest hashes readable while new
	// revisions label the evidentiary meaning of their geometry explicitly.
	sceneClassification: z.enum(['MEASURED_MULTI_IMAGE', 'SINGLE_IMAGE_HYPOTHESIS', 'UNLINKED_SCENE_HYPOTHESIS', 'SYNTHETIC_FIXTURE']).optional(),
	revision: z.number().int().positive(),
	parentManifestSha256: digest.nullable(),
	createdAt: z.string().datetime(),
	coordinateFrame: z.enum(['GLTF_Y_UP_METERS', 'SPZ_RUB', 'LOCAL_UNCALIBRATED']),
	objects: z.array(sceneDocumentObjectV1Schema).max(10_000),
	animations: z.array(z.object({ clipId: z.string().uuid(), name: z.string().min(1).max(200), durationSeconds: finite.nonnegative(), frameRate: finite.positive().nullable() }).strict()).max(1_000),
	// Optional additive provenance for clips generated from reviewed source-time paths.
	sceneAnimationBindings: z.array(sceneAnimationBindingV1Schema).max(1_000).optional(),
	evidenceBindings: z.array(z.object({ evidenceId: z.string().uuid(), sourceRevision }).strict()).max(10_000).optional(),
	// Optional additive source-time links preserve earlier v1 scene manifests.
	videoEventBindings: z.array(sceneVideoEventBindingV1Schema).max(10_000).optional(),
	// General actor/prop presentation cues; this stays optional for old v1 hashes.
	sceneTimelineCues: z.array(sceneTimelineCueV1Schema).max(10_000).optional(),
	// Optional deterministic authoring dynamics (moon, movers, actors, triggers, destructibles).
	sceneDynamics: sceneDynamicsV1Schema.optional(),
	// Optional illustrative markers and shot lists; absent in earlier v1 scenes, so their hashes hold.
	cutscenes: sceneCutscenesV1Schema.optional(),
	proceduralPreviewDraft: scenePreviewDraftV1Schema.optional(),
	imageStorybookChapter: storybookImageChapterV1Schema.optional(),
	// Case-level storyboards can contain multiple still-image chapters. Each chapter
	// remains in ORIGINAL_IMAGE_PIXELS until a separately reviewed alignment exists.
	imageStorybookChapters: z.array(storybookImageChapterV1Schema).max(256).optional(),
	// Optional reviewed 2D ground-plane proposals; they do not assert height or a 3D pose.
	groundPlaneTrackProposals: z.array(sceneGroundPlaneTrackProposalV1Schema).max(1_000).optional(),
	// Optional to preserve canonical hashes for existing v1 scene manifests.
	surfaceMarkers: z.array(surfaceMarkerV1Schema).max(10_000).optional(),
	// Additive scene ontology and geometry recipe persistence (preserves historical v1 manifest hashes)
	sceneOntologyTuples: z.array(sceneLinkedTupleV1Schema).max(50_000).optional(),
	geometryRecipes: z.array(sceneGeometryRecipeV1Schema).max(10_000).optional(),
	authoredSceneObjects: z.array(sceneObjectInstanceV1Schema).max(10_000).optional(),
	evidenceSources: z.array(z.object({
		evidenceId: z.string().uuid(),
		sourceRevision,
		format: z.literal('SPZ'),
		coordinateSystem: z.literal('RUB'),
		decoderRevision: z.string().min(1).max(100),
		representationRevision: z.string().min(1).max(100)
	}).strict()).max(10_000).default([]),
	// Optional to preserve hashes of existing v1 manifests. Calibration maps SPZ RUB
	// coordinates into the scene's GLTF-compatible Y-up meter frame, not GPS coordinates.
	calibration: sceneCalibrationV1Schema.optional(),
	// Full-rotation alternative to `calibration`; a revision carries at most one of the two.
	calibrationV2: sceneCalibrationV2Schema.optional(),
	// Real object size per saved SPZ marker, bound to the source revision. Optional for old hashes.
	spzMarkerSizes: z.array(z.object({
		markerId: z.string().uuid(),
		evidenceId: z.string().uuid(),
		sourceRevision,
		sizeMeters: finite.positive().max(10_000)
	}).strict()).max(10_000)
		.refine((sizes) => new Set(sizes.map((size) => size.markerId)).size === sizes.length, 'SPZ marker size IDs must be unique')
		.optional(),
	assets: z.array(z.object({
		assetId: z.string().uuid(), format: z.enum(['GLB', 'OBJ', 'FBX', 'SPZ', 'SOG', 'RAD', 'RADC', 'IMAGE_JPEG', 'IMAGE_PNG', 'IMAGE_GIF', 'IMAGE_WEBP']), sha256: digest,
		bytes: z.number().int().positive(), role: z.enum(['SOURCE', 'DERIVED', 'PREVIEW', 'LOD']),
		// Optional so existing v1 manifest hashes and imported assets remain unchanged.
		modelGeneration: generatedSceneAssetProvenanceV1Schema.optional(),
		derivation: z.object({
			parentAssetSha256: digest,
			producer: z.string().min(1).max(200),
			producerVersion: z.string().min(1).max(100),
			lodLevel: z.number().int().nonnegative(),
			chunkId: z.string().min(1).max(200)
		}).strict().optional()
	}).strict()).max(10_000),
	quality: z.object({
		triangleBudget: z.number().int().positive().nullable(),
		triangleCount: z.number().int().nonnegative(),
		textureBytes: z.number().int().nonnegative().nullable(),
		derivedAssetBytes: z.number().int().nonnegative(),
		derivedAssetByteBudget: z.number().int().positive(),
		derivedAssetByteStatus: z.enum(['WITHIN_BUDGET', 'BUDGET_NOT_MET']),
		status: z.enum(['NOT_ASSESSED', 'PASSED', 'FAILED'])
	}).strict()
}).strict().superRefine((document, context) => {
	const plan = document.proceduralPreviewDraft?.plan;
	if (plan) {
		const evidence = new Map(document.evidenceBindings?.map((source) => [source.evidenceId, source.sourceRevision]));
		if (document.status !== 'HYPOTHESIS' || document.coordinateFrame !== 'LOCAL_UNCALIBRATED' ||
			plan.caseId !== document.caseId || plan.sceneId !== document.sceneId || plan.expectedSceneRevision >= document.revision ||
			plan.sources.some((source) => evidence.get(source.evidenceId) !== source.sourceRevision)) {
			context.addIssue({ code: 'custom', path: ['proceduralPreviewDraft'], message: 'Draft scope, revision and evidence must match its scene document' });
		}
		const edits = document.proceduralPreviewDraft?.polygonEdits ?? [];
		const notes = document.proceduralPreviewDraft?.contourNotes ?? [];
		if (edits.length || notes.length) {
			const bases = collectSceneReviewedPolygonsV1([
				...(document.imageStorybookChapter ? [document.imageStorybookChapter] : []), ...(document.imageStorybookChapters ?? [])
			], plan.sources);
			const noteIds = new Set<string>();
			for (const [index, note] of notes.entries()) {
				const matches = bases.filter((base) => base.objectId === note.objectId);
				if (noteIds.has(note.id) || matches.length !== 1 || !matchesSceneContourBindingV1(matches[0]!, note)) {
					context.addIssue({ code: 'custom', path: ['proceduralPreviewDraft', 'contourNotes', index], message: 'Contour notes require a unique ID and the exact reviewed contour binding' });
				}
				noteIds.add(note.id);
			}
			const vertices = edits.reduce((count, { polygon }) =>
				count + polygon.outer.length + polygon.holes.reduce((sum, ring) => sum + ring.length, 0), 0);
			const path = ['proceduralPreviewDraft', 'polygonEdits'];
			if (vertices > 4096 || new Set(edits.map((edit) => edit.objectId)).size !== edits.length) {
				context.addIssue({ code: 'custom', path, message: 'Polygon edits exceed the vertex budget or contain duplicate objects' });
			} else {
				for (const [index, edit] of edits.entries()) {
					const base = bases.filter((item) => item.objectId === edit.objectId);
					try {
						if (base.length !== 1) throw new Error('Unknown or ambiguous reviewed contour');
						applyScenePolygonEditV1(base[0]!, edit);
					} catch {
						context.addIssue({ code: 'custom', path: [...path, index], message: 'Polygon edit must preserve its exact reviewed base and valid source-pixel topology' });
					}
				}
			}
		}
	}
	if (document.sceneClassification === 'SYNTHETIC_FIXTURE' && document.status !== 'FIXTURE') {
		context.addIssue({ code: 'custom', message: 'Synthetic fixture classification requires FIXTURE lifecycle status', path: ['sceneClassification'] });
	}
	if (document.sceneClassification === 'SINGLE_IMAGE_HYPOTHESIS' && document.status !== 'HYPOTHESIS') {
		context.addIssue({ code: 'custom', message: 'Single-image hypothesis classification requires HYPOTHESIS lifecycle status', path: ['sceneClassification'] });
	}
	if (document.sceneClassification === 'UNLINKED_SCENE_HYPOTHESIS') {
		if (document.status !== 'HYPOTHESIS') {
			context.addIssue({ code: 'custom', message: 'Unlinked scene hypothesis classification requires HYPOTHESIS lifecycle status', path: ['sceneClassification'] });
		}
		if ((document.evidenceBindings?.length ?? 0) > 0) {
			context.addIssue({ code: 'custom', message: 'Unlinked scene hypotheses cannot claim evidence bindings', path: ['evidenceBindings'] });
		}
	}
	if (document.status === 'MEASURED' && document.geometryRecipes?.some((recipe) => recipe.primitiveKind !== 'glb' && recipe.primitiveKind !== 'instanced_mesh')) {
		context.addIssue({ code: 'custom', message: 'Placeholder primitive geometry is illustrative and cannot appear in a measured scene', path: ['geometryRecipes'] });
	}
	if (document.sceneClassification === 'MEASURED_MULTI_IMAGE') {
		const distinctSources = new Set([
			...(document.evidenceBindings ?? []).map((binding) => binding.evidenceId),
			...document.evidenceSources.map((source) => source.evidenceId)
		]);
		if (document.status !== 'MEASURED' || distinctSources.size < 2) {
			context.addIssue({ code: 'custom', message: 'Measured multi-image classification requires MEASURED status and at least two distinct evidence sources', path: ['sceneClassification'] });
		}
	}
	const measuredDerivedBytes = document.assets.reduce((sum, asset) => sum + (asset.role === 'DERIVED' || asset.role === 'LOD' ? asset.bytes : 0), 0);
	if (document.quality.derivedAssetBytes !== measuredDerivedBytes) {
		context.addIssue({ code: 'custom', message: 'Derived asset byte receipt must equal the measured DERIVED and LOD asset bytes', path: ['quality', 'derivedAssetBytes'] });
	}
	const expectedByteStatus = measuredDerivedBytes <= document.quality.derivedAssetByteBudget ? 'WITHIN_BUDGET' : 'BUDGET_NOT_MET';
	if (document.quality.derivedAssetByteStatus !== expectedByteStatus) {
		context.addIssue({ code: 'custom', message: `Derived asset byte status must be ${expectedByteStatus}`, path: ['quality', 'derivedAssetByteStatus'] });
	}
	const objectIds = new Set<string>();
	const evidenceIds = new Set<string>();
	for (const [index, binding] of (document.evidenceBindings ?? []).entries()) {
		if (evidenceIds.has(binding.evidenceId)) context.addIssue({ code: 'custom', message: 'Duplicate evidence binding', path: ['evidenceBindings', index, 'evidenceId'] });
		evidenceIds.add(binding.evidenceId);
	}
	for (const [index, source] of document.evidenceSources.entries()) {
		if (evidenceIds.has(source.evidenceId)) context.addIssue({ code: 'custom', message: 'Duplicate evidence source binding', path: ['evidenceSources', index, 'evidenceId'] });
		evidenceIds.add(source.evidenceId);
	}
	const sourceRevisions = new Map<string, string>();
	for (const binding of (document.evidenceBindings ?? [])) sourceRevisions.set(binding.evidenceId, binding.sourceRevision);
	for (const source of document.evidenceSources) sourceRevisions.set(source.evidenceId, source.sourceRevision);
	if (document.imageStorybookChapter && sourceRevisions.get(document.imageStorybookChapter.evidenceId) !== document.imageStorybookChapter.sourceRevision) {
		context.addIssue({ code: 'custom', message: 'Image chapter must match an evidence revision in this scene', path: ['imageStorybookChapter', 'sourceRevision'] });
	}
	const imageChapters = [
		...(document.imageStorybookChapter ? [document.imageStorybookChapter] : []),
		...(document.imageStorybookChapters ?? [])
	];
	const imageChapterIds = new Set<string>();
	for (const [index, chapter] of imageChapters.entries()) {
		if (imageChapterIds.has(chapter.chapterId)) {
			context.addIssue({ code: 'custom', message: 'Image chapter IDs must be unique in a scene revision', path: ['imageStorybookChapters', index, 'chapterId'] });
		}
		imageChapterIds.add(chapter.chapterId);
		if (sourceRevisions.get(chapter.evidenceId) !== chapter.sourceRevision) {
			context.addIssue({ code: 'custom', message: 'Every image chapter must match a source revision bound to this scene', path: ['imageStorybookChapters', index, 'sourceRevision'] });
		}
	}
	const linkedVideoEvents = new Set<string>();
	for (const [index, binding] of (document.videoEventBindings ?? []).entries()) {
		const identity = `${binding.evidenceId}:${binding.eventId}`;
		if (linkedVideoEvents.has(identity)) {
			context.addIssue({ code: 'custom', message: 'Duplicate video event binding', path: ['videoEventBindings', index, 'eventId'] });
		}
		linkedVideoEvents.add(identity);
		if (sourceRevisions.get(binding.evidenceId) !== binding.sourceRevision) {
			context.addIssue({ code: 'custom', message: 'Video event binding must match an evidence revision in this scene', path: ['videoEventBindings', index, 'sourceRevision'] });
		}
	}
	const groundTrackIds = new Set<string>();
	for (const [index, track] of (document.groundPlaneTrackProposals ?? []).entries()) {
		if (groundTrackIds.has(track.proposalId)) context.addIssue({ code: 'custom', message: 'Duplicate ground-plane track proposal ID', path: ['groundPlaneTrackProposals', index, 'proposalId'] });
		groundTrackIds.add(track.proposalId);
		if (sourceRevisions.get(track.evidenceId) !== track.sourceRevision) {
			context.addIssue({ code: 'custom', message: 'Ground-plane track must match an evidence revision in this scene', path: ['groundPlaneTrackProposals', index, 'sourceRevision'] });
		}
	}
	const animationIds = new Set<string>();
	for (const [index, binding] of (document.sceneAnimationBindings ?? []).entries()) {
		if (animationIds.has(binding.clipId)) context.addIssue({ code: 'custom', message: 'Duplicate synthesized animation clip binding', path: ['sceneAnimationBindings', index, 'clipId'] });
		animationIds.add(binding.clipId);
		const animation = document.animations.find((candidate) => candidate.clipId === binding.clipId);
		if (!animation || animation.frameRate !== binding.frameRate || Math.abs(animation.durationSeconds - (binding.endPtsUs - binding.startPtsUs) / 1_000_000) > 1e-6) {
			context.addIssue({ code: 'custom', message: 'Animation registry entry must match its source-time binding', path: ['sceneAnimationBindings', index, 'clipId'] });
		}
		const asset = document.assets.find((candidate) => candidate.assetId === binding.assetId);
		if (!asset || asset.format !== 'GLB' || asset.role !== 'DERIVED' || asset.sha256 !== binding.assetSha256 || asset.bytes !== binding.assetBytes) {
			context.addIssue({ code: 'custom', message: 'Synthesized animation must reference its registered derived GLB asset', path: ['sceneAnimationBindings', index, 'assetId'] });
		}
		const proposal = (document.groundPlaneTrackProposals ?? []).find((candidate) => candidate.proposalId === binding.proposalId);
		const orderedPoints = proposal ? [...proposal.points].sort((a, b) => a.framePtsUs - b.framePtsUs) : [];
		if (!proposal || proposal.evidenceId !== binding.evidenceId || proposal.sourceRevision !== binding.sourceRevision ||
			proposal.analysisRevision !== binding.analysisRevision || proposal.calibrationRevisionId !== binding.calibrationRevisionId ||
			orderedPoints[0]?.framePtsUs !== binding.startPtsUs || orderedPoints.at(-1)?.framePtsUs !== binding.endPtsUs) {
			context.addIssue({ code: 'custom', message: 'Synthesized animation must match the exact reviewed source-time track', path: ['sceneAnimationBindings', index, 'proposalId'] });
		}
		if (sourceRevisions.get(binding.evidenceId) !== binding.sourceRevision) {
			context.addIssue({ code: 'custom', message: 'Synthesized animation must match an evidence revision in this scene', path: ['sceneAnimationBindings', index, 'sourceRevision'] });
		}
		if (binding.eventId) {
			const event = (document.videoEventBindings ?? []).find((candidate) => candidate.eventId === binding.eventId
				&& candidate.evidenceId === binding.evidenceId && candidate.sourceRevision === binding.sourceRevision
				&& candidate.analysisRevision === binding.analysisRevision && candidate.reviewState === 'APPROVED_FOR_SCENE_PROPOSAL');
			const animationStartMs = binding.startPtsUs / 1_000;
			const animationEndMs = binding.endPtsUs / 1_000;
			if (!event || animationEndMs <= event.startMs || animationStartMs >= event.endMs) {
				context.addIssue({ code: 'custom', message: 'Animation event link must match an approved source event and overlap its source interval', path: ['sceneAnimationBindings', index, 'eventId'] });
			}
		}
	}
	const admittedSourceHashes = new Set(document.assets.map((asset) => asset.sha256));
	for (const binding of (document.evidenceBindings ?? [])) admittedSourceHashes.add(binding.sourceRevision.slice('sha256:'.length));
	for (const source of document.evidenceSources) admittedSourceHashes.add(source.sourceRevision.slice('sha256:'.length));
	if (document.calibration && document.calibrationV2) {
		context.addIssue({ code: 'custom', message: 'A scene revision carries one splat calibration, V1 or V2', path: ['calibrationV2'] });
	}
	for (const key of ['calibration', 'calibrationV2'] as const) {
		const calibration = document[key];
		if (!calibration) continue;
		if (document.coordinateFrame !== 'GLTF_Y_UP_METERS') context.addIssue({ code: 'custom', message: 'Splat calibration target requires GLTF_Y_UP_METERS scene coordinates', path: ['coordinateFrame'] });
		const calibratedEvidenceSource = document.evidenceSources.some((source) => source.format === 'SPZ' && source.coordinateSystem === 'RUB' && source.sourceRevision === `sha256:${calibration.sourceSha256}`);
		if (!calibratedEvidenceSource) context.addIssue({ code: 'custom', message: 'Calibration source hash must match an SPZ evidence source revision', path: [key, 'sourceSha256'] });
	}
	for (const [index, asset] of document.assets.entries()) {
		if (asset.modelGeneration) {
			if (asset.role !== 'DERIVED' || asset.format !== 'GLB') {
				context.addIssue({ code: 'custom', message: 'Model-generated provenance is only valid on a derived GLB asset', path: ['assets', index, 'modelGeneration'] });
			}
			if (asset.modelGeneration.outputSha256 !== asset.sha256) {
				context.addIssue({ code: 'custom', message: 'Generated GLB output hash must match the scene asset hash', path: ['assets', index, 'modelGeneration', 'outputSha256'] });
			}
			if (sourceRevisions.get(asset.modelGeneration.source.evidenceId) !== asset.modelGeneration.source.sourceRevision) {
				context.addIssue({ code: 'custom', message: 'Generated scene asset must bind to the exact evidence revision in this scene manifest', path: ['assets', index, 'modelGeneration', 'source'] });
			}
		}
		if (asset.role === 'LOD') {
			if (!asset.derivation) {
				context.addIssue({ code: 'custom', message: 'LOD asset requires source hash and producer lineage', path: ['assets', index, 'derivation'] });
			} else if (!admittedSourceHashes.has(asset.derivation.parentAssetSha256)) {
				context.addIssue({ code: 'custom', message: 'LOD parent hash must match a manifest asset or evidence source revision', path: ['assets', index, 'derivation', 'parentAssetSha256'] });
			}
		}
	}
	const markersById = new Set<string>();
	const objectsById = new Map(document.objects.map((object) => [object.objectId, object]));
	for (const [index, marker] of (document.surfaceMarkers ?? []).entries()) {
		if (markersById.has(marker.markerId)) context.addIssue({ code: 'custom', message: 'Duplicate surface marker ID', path: ['surfaceMarkers', index, 'markerId'] });
		markersById.add(marker.markerId);
		if (document.sceneClassification === 'SINGLE_IMAGE_HYPOTHESIS' && marker.anchorKind !== 'MESH_SURFACE_HYPOTHESIS') {
			context.addIssue({ code: 'custom', message: 'Hypothesis-scene anchors must be explicitly classified as mesh-surface hypotheses', path: ['surfaceMarkers', index, 'anchorKind'] });
		}
		if (sourceRevisions.get(marker.evidenceId) !== marker.sourceRevision) {
			context.addIssue({ code: 'custom', message: 'Surface marker must match a manifest evidence source revision', path: ['surfaceMarkers', index, 'sourceRevision'] });
		}
		const mesh = objectsById.get(marker.meshObjectId);
		if (!document.assets.some((asset) => (asset.role === 'DERIVED' || asset.role === 'LOD') && asset.sha256 === marker.meshAssetSha256)) {
			context.addIssue({ code: 'custom', message: 'Surface marker must bind to a revision asset SHA-256', path: ['surfaceMarkers', index, 'meshAssetSha256'] });
		}
		if (!mesh || mesh.kind !== 'MESH' || !mesh.geometry || marker.triangleIndex >= mesh.geometry.triangleCount) {
			context.addIssue({ code: 'custom', message: 'Surface marker must target a triangle in a manifest mesh object', path: ['surfaceMarkers', index, 'meshObjectId'] });
		} else if (mesh.geometry.boneCount > 0) {
			context.addIssue({ code: 'custom', message: 'Skinned geometry needs a bone-qualified anchor contract', path: ['surfaceMarkers', index, 'meshObjectId'] });
		} else if (mesh.assetSha256 !== marker.meshAssetSha256) {
			context.addIssue({ code: 'custom', message: 'Surface marker asset hash must match its target mesh object', path: ['surfaceMarkers', index, 'meshAssetSha256'] });
		}
	}
	for (const [index, object] of document.objects.entries()) {
		if (objectIds.has(object.objectId)) context.addIssue({ code: 'custom', message: 'Duplicate objectId', path: ['objects', index, 'objectId'] });
		objectIds.add(object.objectId);
		const objectSources = new Map<string, string>();
		for (const [sourceIndex, binding] of (object.sourceBindings ?? []).entries()) {
			if (sourceRevisions.get(binding.evidenceId) !== binding.sourceRevision) {
				context.addIssue({ code: 'custom', message: 'Object source binding must match an evidence revision in this scene', path: ['objects', index, 'sourceBindings', sourceIndex] });
			}
			objectSources.set(binding.evidenceId, binding.sourceRevision);
		}
		for (const [recommendationIndex, recommendation] of (object.reviewedRecommendations ?? []).entries()) {
			for (const [bindingIndex, binding] of recommendation.sourceBindings.entries()) {
				if (objectSources.get(binding.evidenceId) !== binding.sourceRevision) {
					context.addIssue({ code: 'custom', message: 'Accepted recommendation must cite an exact source revision bound to its target object', path: ['objects', index, 'reviewedRecommendations', recommendationIndex, 'sourceBindings', bindingIndex] });
				}
			}
		}
	}
	const cueIds = new Set<string>();
	const cueEventIds = new Set<string>();
	for (const [index, cue] of (document.sceneTimelineCues ?? []).entries()) {
		if (cueIds.has(cue.cueId)) context.addIssue({ code: 'custom', message: 'Scene timeline cue IDs must be unique', path: ['sceneTimelineCues', index, 'cueId'] });
		cueIds.add(cue.cueId);
		if (cueEventIds.has(cue.eventId)) context.addIssue({ code: 'custom', message: 'Each scene event may have only one timeline cue per revision', path: ['sceneTimelineCues', index, 'eventId'] });
		cueEventIds.add(cue.eventId);
		for (const [targetIndex, target] of cue.targets.entries()) {
			if (!objectIds.has(target.objectId)) context.addIssue({ code: 'custom', message: 'Scene timeline cue target must exist in this manifest', path: ['sceneTimelineCues', index, 'targets', targetIndex, 'objectId'] });
		}
		const evidenceSource = cue.source;
		if (evidenceSource.kind !== 'EVIDENCE') continue;
		if (sourceRevisions.get(evidenceSource.evidenceId) !== evidenceSource.sourceRevision) {
			context.addIssue({ code: 'custom', message: 'Evidence-backed cue must match an evidence revision in this scene', path: ['sceneTimelineCues', index, 'source'] });
		}
		const approvedEvent = (document.videoEventBindings ?? []).find((event) => event.eventId === cue.eventId
			&& event.evidenceId === evidenceSource.evidenceId && event.sourceRevision === evidenceSource.sourceRevision
			&& event.analysisRevision === evidenceSource.analysisRevision && event.reviewState === 'APPROVED_FOR_SCENE_PROPOSAL'
			&& event.sourceClock?.clockId === cue.clockId && event.sourceClock?.timeBasis === cue.timeBasis
			&& event.sourceClock?.uncertaintyMs === cue.uncertaintyMs
			&& cue.startMs >= event.startMs && cue.endMs <= event.endMs);
		if (!approvedEvent) context.addIssue({ code: 'custom', message: 'Evidence-backed cue must fit an approved event interval in this scene', path: ['sceneTimelineCues', index, 'eventId'] });
	}
	if (document.sceneDynamics) {
		for (const objectId of sceneDynamicsObjectRefsV1(document.sceneDynamics)) {
			if (!objectIds.has(objectId)) context.addIssue({ code: 'custom', message: 'Scene dynamics reference an object missing from this manifest', path: ['sceneDynamics'] });
		}
	}
	for (const [index, object] of document.objects.entries()) {
		if (object.parentObjectId && !objectIds.has(object.parentObjectId)) context.addIssue({ code: 'custom', message: 'Parent object is not in this manifest', path: ['objects', index, 'parentObjectId'] });
	}
	// Three.js object hierarchies must be trees/forests. A parent cycle makes
	// world-matrix propagation and revision readback undefined, even if every ID exists.
	const objectIndexById = new Map(document.objects.map((object, index) => [object.objectId, index]));
	const visitState = new Map<string, 1 | 2>();
	const visitParentChain = (objectId: string) => {
		const state = visitState.get(objectId);
		if (state === 2) return;
		if (state === 1) return;
		visitState.set(objectId, 1);
		const index = objectIndexById.get(objectId);
		if (
			index === undefined ||
			!Number.isInteger(index) ||
			index < 0 ||
			index >= document.objects.length
		) {
			context.addIssue({
				code: 'custom',
				message: 'Scene object index is invalid or out of range',
				path: ['objects']
			});
			return;
		}
		const parentId = document.objects[index].parentObjectId;
		if (parentId && objectIndexById.has(parentId)) {
			if (visitState.get(parentId) === 1) {
				context.addIssue({
					code: 'custom',
					message: 'Scene object parent hierarchy contains a cycle',
					path: ['objects', index, 'parentObjectId']
				});
			} else {
				visitParentChain(parentId);
			}
		}
		visitState.set(objectId, 2);
	};
	for (const object of document.objects) visitParentChain(object.objectId);
});

export type SceneDocumentV1 = z.infer<typeof sceneDocumentV1Schema>;

/** Resolve calibration only for the exact exhibit source revision admitted by this manifest. */
export function calibrationForEvidenceV1(document: SceneDocumentV1, evidenceId: string, sourceRevision: string) {
	const source = document.evidenceSources.find((candidate) => candidate.evidenceId === evidenceId && candidate.sourceRevision === sourceRevision);
	if (!source || source.format !== 'SPZ' || source.coordinateSystem !== 'RUB' || !document.calibration) return null;
	return document.calibration.sourceSha256 === sourceRevision.slice('sha256:'.length) ? document.calibration : null;
}

/** As `calibrationForEvidenceV1`, for the full-rotation calibration. */
export function calibrationForEvidenceV2(document: SceneDocumentV1, evidenceId: string, sourceRevision: string) {
	const source = document.evidenceSources.find((candidate) => candidate.evidenceId === evidenceId && candidate.sourceRevision === sourceRevision);
	if (!source || source.format !== 'SPZ' || source.coordinateSystem !== 'RUB' || !document.calibrationV2) return null;
	return document.calibrationV2.sourceSha256 === sourceRevision.slice('sha256:'.length) ? document.calibrationV2 : null;
}

/** Canonical JSON encoding shared by the scene server and browser readback verifier. */
export function stableStringifySceneDocumentV1(value: unknown): string {
	if (value === null || typeof value !== 'object') {
		const encoded = JSON.stringify(value);
		if (encoded === undefined) throw new TypeError('Scene manifest contains a non-JSON value.');
		return encoded;
	}
	if (Array.isArray(value)) return `[${value.map(stableStringifySceneDocumentV1).join(',')}]`;
	return `{${Object.entries(value as Record<string, unknown>)
		.sort(([left], [right]) => left.localeCompare(right))
		.map(([key, entry]) => `${JSON.stringify(key)}:${stableStringifySceneDocumentV1(entry)}`)
		.join(',')}}`;
}

/** Validate and freeze a manifest revision. Caller supplies trusted source identity and measured asset receipts. */
export function createSceneDocumentV1(input: unknown): Readonly<SceneDocumentV1> {
	const parsed = sceneDocumentV1Schema.parse(input);
	return deepFreeze(parsed);
}

function deepFreeze<T>(value: T): Readonly<T> {
	if (value && typeof value === 'object' && !Object.isFrozen(value)) {
		Object.freeze(value);
		for (const child of Object.values(value as Record<string, unknown>)) deepFreeze(child);
	}
	return value;
}
