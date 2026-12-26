import { describe, expect, it } from 'vitest';
import {
	boundAnchorRowValuesV1,
	evaluateMarkerAnchorV1,
	parseBoundMarkerAnchorV1,
	type MarkerAnchorContextV1,
} from './marker-anchor-binding-v1.js';

const rev = `sha256:${'a'.repeat(64)}`;
const other = `sha256:${'b'.repeat(64)}`;
const assetId = '11111111-1111-4111-8111-111111111111';
const meshAsset = { assetId, assetSha256: 'c'.repeat(64) };
const image = { kind: 'IMAGE_UV' as const, u: 0.25, v: 0.5 };
const meshAnchor = { kind: 'MESH_SURFACE' as const, meshId: 'body', triangleIndex: 3, barycentric: [1, 0, 0] as [number, number, number] };
const videoFrame = { sourceRevision: rev, frameIndex: 12, framePtsUs: 500_000 };
const videoContext: MarkerAnchorContextV1 = { mediaKind: 'VIDEO', currentSourceRevision: rev, frames: [{ frameIndex: 12, framePtsUs: 500_000 }] };
const meshContext: MarkerAnchorContextV1 = {
	mediaKind: 'MESH_ONLY', currentSourceRevision: rev,
	currentMesh: { ...meshAsset, meshId: 'body', triangleCount: 10 },
};

describe('parseBoundMarkerAnchorV1', () => {
	it('requires a frame on video and a mesh asset on a mesh anchor', () => {
		expect(() => parseBoundMarkerAnchorV1({ anchor: image, sourceRevision: rev }, 'VIDEO')).toThrow('MARKER_VIDEO_FRAME_REQUIRED');
		expect(() => parseBoundMarkerAnchorV1({ anchor: image, sourceRevision: other, videoFrame }, 'VIDEO')).toThrow('MARKER_FRAME_SOURCE_REVISION_MISMATCH');
		expect(() => parseBoundMarkerAnchorV1({ anchor: image, sourceRevision: rev, videoFrame }, 'IMAGE')).toThrow('MARKER_STILL_IMAGE_HAS_FRAME_REF');
		expect(() => parseBoundMarkerAnchorV1({ anchor: meshAnchor, sourceRevision: rev }, 'MESH_ONLY')).toThrow('MARKER_MESH_ASSET_REQUIRED');
	});

	it('maps to anchor columns plus the proposed reference columns, always DRAFT', () => {
		const bound = parseBoundMarkerAnchorV1({ anchor: image, sourceRevision: rev, videoFrame }, 'VIDEO');
		expect(boundAnchorRowValuesV1(bound)).toMatchObject({
			anchorKind: 'IMAGE_UV', anchorStatus: 'DRAFT', frameIndex: 12, framePtsUs: 500_000, meshAssetId: null,
		});
	});
});

describe('evaluateMarkerAnchorV1', () => {
	const videoMarker = { anchor: image, sourceRevision: rev, videoFrame };
	const meshMarker = { anchor: meshAnchor, sourceRevision: rev, meshAsset };

	it('is CURRENT only when every reference resolves', () => {
		expect(evaluateMarkerAnchorV1(videoMarker, videoContext)).toEqual({ state: 'CURRENT', reasons: [] });
		expect(evaluateMarkerAnchorV1(meshMarker, meshContext)).toEqual({ state: 'CURRENT', reasons: [] });
	});

	it('reports STALE on a changed source or mesh revision', () => {
		expect(evaluateMarkerAnchorV1(videoMarker, { ...videoContext, currentSourceRevision: other }).state).toBe('STALE');
		expect(evaluateMarkerAnchorV1(meshMarker, { ...meshContext, currentMesh: { ...meshContext.currentMesh!, assetSha256: 'd'.repeat(64) } }))
			.toEqual({ state: 'STALE', reasons: ['MESH_REVISION_CHANGED'] });
	});

	it('reports INVALID for a triangle or frame that does not exist', () => {
		expect(evaluateMarkerAnchorV1(meshMarker, { ...meshContext, currentMesh: { ...meshContext.currentMesh!, triangleCount: 3 } }).reasons)
			.toEqual(['TRIANGLE_INDEX_OUT_OF_RANGE']);
		expect(evaluateMarkerAnchorV1(videoMarker, { ...videoContext, frames: [{ frameIndex: 12, framePtsUs: 1 }] }).state).toBe('INVALID');
	});

	it('never calls a legacy row without references CURRENT', () => {
		expect(evaluateMarkerAnchorV1({ anchor: meshAnchor, sourceRevision: rev }, meshContext).state).toBe('UNVERIFIABLE');
		expect(evaluateMarkerAnchorV1({ anchor: image, sourceRevision: rev }, videoContext).reasons).toEqual(['VIDEO_FRAME_REQUIRED']);
		expect(evaluateMarkerAnchorV1({ anchor: image, sourceRevision: null }, { mediaKind: 'IMAGE', currentSourceRevision: rev }).state).toBe('UNVERIFIABLE');
	});
});
