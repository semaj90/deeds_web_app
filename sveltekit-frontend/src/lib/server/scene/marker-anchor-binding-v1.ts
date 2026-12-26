/**
 * MARK-02 / MARK-03: what a marker anchor was placed ON, and whether that is still current.
 *
 * - MESH_SURFACE: the scene_assets row (asset id + content sha256, which is the mesh revision) and
 *   the triangle count of the addressed mesh, so a triangle index can be checked.
 * - IMAGE_UV on video: the decoded frame (index + PTS), bound to the frame's source revision.
 *
 * Extends the anchor owner in ../scene-markers/marker-anchor-v1.ts; it does not replace it.
 * Pure module: no database. The caller resolves the current revision, asset row and frame list.
 * The columns used by boundAnchorRowValuesV1 are only PROPOSED
 * (drizzle/manual/20261225_scene_markers_mesh_video_refs_v1_PROPOSAL.sql); no writer uses them yet.
 */
import { z } from 'zod';
import { anchorRowValues, imageUvAnchorSchema, meshSurfaceAnchorSchema } from '../scene-markers/marker-anchor-v1.js';

const sha256Revision = z.string().regex(/^sha256:[0-9a-f]{64}$/);
const safeInt = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);

export const videoFrameRefV1Schema = z.object({
	/** Revision of the video the frame was decoded from. */
	sourceRevision: sha256Revision,
	frameIndex: safeInt.max(0x7fffffff),
	framePtsUs: safeInt,
}).strict();
export type VideoFrameRefV1 = z.infer<typeof videoFrameRefV1Schema>;

export const meshAssetRefV1Schema = z.object({
	assetId: z.string().uuid(),
	/** Bare hex, as stored in scene_assets.sha256. */
	assetSha256: z.string().regex(/^[0-9a-f]{64}$/),
}).strict();
export type MeshAssetRefV1 = z.infer<typeof meshAssetRefV1Schema>;

export const boundMarkerAnchorV1Schema = z.object({
	anchor: z.discriminatedUnion('kind', [imageUvAnchorSchema, meshSurfaceAnchorSchema]),
	sourceRevision: sha256Revision,
	videoFrame: videoFrameRefV1Schema.optional(),
	meshAsset: meshAssetRefV1Schema.optional(),
}).strict();
export type BoundMarkerAnchorV1 = z.infer<typeof boundMarkerAnchorV1Schema>;

export type AnchorMediaKindV1 = 'IMAGE' | 'VIDEO' | 'MESH_ONLY';

/** Write-side check for a NEW anchor. Throws with a stable code; legacy rows go through evaluate. */
export function parseBoundMarkerAnchorV1(input: unknown, mediaKind: AnchorMediaKindV1): BoundMarkerAnchorV1 {
	const bound = boundMarkerAnchorV1Schema.parse(input);
	if (bound.anchor.kind === 'IMAGE_UV') {
		if (bound.meshAsset) throw new Error('MARKER_IMAGE_ANCHOR_HAS_MESH_REF');
		if (mediaKind === 'MESH_ONLY') throw new Error('MARKER_IMAGE_ANCHOR_NEEDS_IMAGE_OR_VIDEO');
		if (mediaKind === 'VIDEO' && !bound.videoFrame) throw new Error('MARKER_VIDEO_FRAME_REQUIRED');
		if (mediaKind === 'IMAGE' && bound.videoFrame) throw new Error('MARKER_STILL_IMAGE_HAS_FRAME_REF');
		if (bound.videoFrame && bound.videoFrame.sourceRevision !== bound.sourceRevision) {
			throw new Error('MARKER_FRAME_SOURCE_REVISION_MISMATCH');
		}
	} else {
		if (!bound.meshAsset) throw new Error('MARKER_MESH_ASSET_REQUIRED');
		if (bound.videoFrame) throw new Error('MARKER_MESH_ANCHOR_HAS_FRAME_REF');
	}
	return bound;
}

export interface MarkerAnchorContextV1 {
	mediaKind: AnchorMediaKindV1;
	/** Current revision of the evidence item. Null when it could not be resolved. */
	currentSourceRevision: string | null;
	/** Decoded frames of the CURRENT video revision. Omit when not resolved. */
	frames?: readonly { frameIndex: number; framePtsUs: number }[];
	/** The current asset behind the marker's mesh, or null when not resolved. */
	currentMesh?: { assetId: string; assetSha256: string; meshId: string; triangleCount: number } | null;
}

export type MarkerAnchorStateV1 = 'CURRENT' | 'STALE' | 'UNVERIFIABLE' | 'INVALID';

export interface StoredMarkerAnchorV1 {
	anchor: BoundMarkerAnchorV1['anchor'];
	sourceRevision: string | null;
	videoFrame?: VideoFrameRefV1 | null;
	meshAsset?: MeshAssetRefV1 | null;
}

/**
 * Readback verdict for a stored anchor. Missing information never yields CURRENT.
 * Precedence: INVALID, then STALE, then UNVERIFIABLE.
 */
export function evaluateMarkerAnchorV1(
	stored: StoredMarkerAnchorV1,
	context: MarkerAnchorContextV1
): { state: MarkerAnchorStateV1; reasons: string[] } {
	const invalid: string[] = [];
	const stale: string[] = [];
	const unknown: string[] = [];

	if (!stored.sourceRevision) unknown.push('ANCHOR_SOURCE_REVISION_MISSING');
	else if (!context.currentSourceRevision) unknown.push('CURRENT_SOURCE_REVISION_UNRESOLVED');
	else if (stored.sourceRevision !== context.currentSourceRevision) stale.push('SOURCE_REVISION_CHANGED');

	if (stored.anchor.kind === 'IMAGE_UV') {
		const frame = stored.videoFrame;
		if (context.mediaKind === 'MESH_ONLY') invalid.push('IMAGE_ANCHOR_ON_NON_IMAGE');
		else if (context.mediaKind === 'IMAGE') {
			if (frame) invalid.push('STILL_IMAGE_HAS_FRAME_REF');
		} else if (!frame) unknown.push('VIDEO_FRAME_REQUIRED');
		else if (stored.sourceRevision && frame.sourceRevision !== stored.sourceRevision) invalid.push('FRAME_SOURCE_REVISION_MISMATCH');
		else if (context.currentSourceRevision && frame.sourceRevision !== context.currentSourceRevision) stale.push('FRAME_SOURCE_REVISION_CHANGED');
		else if (!context.frames) unknown.push('CURRENT_FRAMES_UNRESOLVED');
		else if (!context.frames.some((f) => f.frameIndex === frame.frameIndex && f.framePtsUs === frame.framePtsUs)) invalid.push('FRAME_NOT_FOUND');
	} else {
		const ref = stored.meshAsset;
		const mesh = context.currentMesh;
		if (!ref) unknown.push('MESH_ASSET_REF_MISSING');
		else if (!mesh) unknown.push('CURRENT_MESH_UNRESOLVED');
		else if (ref.assetId !== mesh.assetId || ref.assetSha256 !== mesh.assetSha256) stale.push('MESH_REVISION_CHANGED');
		else if (stored.anchor.meshId !== mesh.meshId) invalid.push('MESH_ID_NOT_IN_ASSET');
		else if (stored.anchor.triangleIndex >= mesh.triangleCount) invalid.push('TRIANGLE_INDEX_OUT_OF_RANGE');
	}

	const reasons = [...invalid, ...stale, ...unknown];
	const state = invalid.length ? 'INVALID' : stale.length ? 'STALE' : unknown.length ? 'UNVERIFIABLE' : 'CURRENT';
	return { state, reasons };
}

/** Row values including the PROPOSED mesh-asset and video-frame columns. */
export function boundAnchorRowValuesV1(bound: BoundMarkerAnchorV1) {
	return {
		...anchorRowValues(bound.anchor),
		sourceRevision: bound.sourceRevision,
		meshAssetId: bound.meshAsset?.assetId ?? null,
		meshAssetSha256: bound.meshAsset?.assetSha256 ?? null,
		frameIndex: bound.videoFrame?.frameIndex ?? null,
		framePtsUs: bound.videoFrame?.framePtsUs ?? null,
	};
}
