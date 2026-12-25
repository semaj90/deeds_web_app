// @vitest-environment node
/**
 * Opt-in live check: a walk path saved in a scene reopens and plays back identically.
 * Writes synthetic, labelled records to the test case only. Needs a running app with scene saving on:
 *   SCENE_WALK_LIVE_URL=http://127.0.0.1:5199 SCENE_WALK_TEST_CASE_ID=<uuid> npx vitest run <this file>
 */
import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { buildTimedWalkPath } from '$lib/courtroom/walk-path-v1.js';
import { db } from '$lib/server/db/client';
import { cases, evidence, evidenceVersions } from '$lib/server/db/schema-postgres.js';
import { fuseVideoEventsV1 } from '$lib/server/features/evidence/video/video-event-fusion-v1.js';
import { buildReviewedVideoStorybookChapterV1 } from '$lib/server/reconstruction/reviewed-video-storybook-chapter-v1.js';
import { humanCoco17PoseSchemaV1 } from '$lib/shared/pose-skeleton-schema-v1.js';
import { createPlanarCameraCalibrationV1 } from '$lib/splat/planar-camera-calibration-v1.js';
import { deriveReviewedGroundPlaneTrackFromHistoryV1 } from '$lib/splat/reviewed-ground-plane-track-v1.js';

const base = process.env.SCENE_WALK_LIVE_URL;
const caseId = process.env.SCENE_WALK_TEST_CASE_ID ?? '';
const sha = (value: string | Uint8Array) => createHash('sha256').update(value).digest('hex');

describe.skipIf(!base || !caseId)('live walk path save and reopen', () => {
	it('replays the same path from the saved scene', async () => {
		const [testCase] = await db.select({ title: cases.title }).from(cases).where(eq(cases.id, caseId));
		if (!testCase?.title.startsWith('TEST ONLY')) throw new Error('REFUSED_NOT_A_TEST_CASE');

		const [evidenceId, annotationId, sceneId, clipId, proposalId] = Array.from({ length: 5 }, () => randomUUID());
		const sourceRevision = `sha256:${sha(`synthetic walk path ${evidenceId}`)}`;
		const analysisRevision = 'test-only-walk-path-v1';
		const calibration = createPlanarCameraCalibrationV1({
			evidenceId, sourceRevision, analysisRevision, calibrationFrameIndex: 0, calibrationFramePtsUs: 0,
			frameWidth: 640, frameHeight: 480, operatorConfirmedFixedCamera: true, toleranceMeters: 0.001,
			fitAnchors: [[0, 0], [640, 0], [640, 480], [0, 480]].map(([x, y], i) => ({ id: `f${i}`, imagePx: [x!, y!], planeM: [x! / 100, y! / 100] })),
			validationAnchors: [[160, 120], [480, 120], [480, 360], [160, 360]].map(([x, y], i) => ({ id: `v${i}`, imagePx: [x!, y!], planeM: [x! / 100, y! / 100] }))
		});
		const poses = [[100, 400], [260, 300], [420, 380]].map((imagePx, i) => ({
			schema: 'atlas.pose-observation.v1', evidenceId, sourceSha256: sourceRevision, sourceRevision, analysisRevision,
			framePtsUs: (i + 1) * 1_000_000, frameIndex: (i + 1) * 30, frameWidth: 640, frameHeight: 480,
			skeletonSchemaId: humanCoco17PoseSchemaV1.schemaId, trackId: 'test-track', trackScopeId: 'test-scope', origin: 'manual',
			modelRevision: null, reviewState: 'UNREVIEWED',
			keypoints: humanCoco17PoseSchemaV1.joints.map(({ index }) => ({ index, x: null, y: null, confidence: 0, visibility: 'not_labeled' })),
			groundContact: { imagePx, footSide: 'left', label: 'operator-marked-ground-contact-candidate' }
		}));
		const review = { evidenceId, caseId, sourceSha256: sourceRevision, analysisRevision, annotationRevisionId: annotationId,
			decision: 'ACCEPTED_FOR_SCENE_PROPOSAL', sceneAdmission: 'APPROVED_FOR_SCENE_PROPOSAL', canonicalAuthority: false };
		const versions = [
			{ id: annotationId, version: 1, metadata: { schema: 'atlas.evidence-annotation-revision.v1', parentSha256: sourceRevision,
				annotation: { poseObservations: poses, planarCameraCalibrations: [calibration] } } },
			...poses.map((pose, i) => ({ id: randomUUID(), version: i + 2, metadata: { ...review, schema: 'atlas.pose-review-decision.v1',
				framePtsUs: pose.framePtsUs, skeletonSchemaId: pose.skeletonSchemaId, trackId: pose.trackId, trackScopeId: pose.trackScopeId,
				groundContactReviewed: true, groundContactDecision: 'ACCEPTED_FOR_SCENE_PROPOSAL' } })),
			{ id: randomUUID(), version: 5, metadata: { ...review, schema: 'atlas.planar-camera-calibration-review.v1',
				calibrationSha256: `sha256:${sha(JSON.stringify(calibration))}`, calibrationFrameIndex: 0, calibrationFramePtsUs: 0,
				cameraFixedWindow: { startPtsUs: 0, endPtsUs: 10_000_000 } } }
		].map((row) => ({ ...row, evidenceId, title: 'TEST ONLY synthetic review' }));

		const frame = { frameIndex: 30, timestampMs: 1500, sourceRevision, analysisRevision, width: 640, height: 480, modelRevision: 'synthetic',
			artifact: { sha256: `sha256:${'b'.repeat(64)}`, sourceRevision, analysisRevision, contentType: 'image/jpeg' },
			objects: [{ label: 'person', confidence: 0.7, bbox: [90, 100, 130, 400] }], ocr: { engine: 'tesseract', status: 'COMPLETED', text: 'TEST' } };
		const timeline = fuseVideoEventsV1({ caseId, evidenceId, transcriptId: randomUUID(), sourceRevision, analysisRevision, frames: [frame],
			transcriptSegments: [{ segmentIndex: 0, startMs: 1000, endMs: 3000, text: 'Synthetic test transcript' }] } as never);
		const event = { ...timeline.events[0]!, reviewStatus: 'APPROVED', sceneAdmission: 'APPROVED_FOR_SCENE_PROPOSAL', reviewedBy: 1, reviewedAt: new Date().toISOString() };
		const videoAnalysis = { schema: 'atlas.video-analysis.v1', sourceRevision, analysisRevision, analysisJobId: randomUUID(), frames: [frame], eventTimeline: { ...timeline, events: [event] } };
		const chapter = buildReviewedVideoStorybookChapterV1({ caseId, evidenceId, sourceRevision, videoAnalysis, eventId: event.eventId } as never)!.chapter;
		// Derive before writing, so an invalid fixture leaves no rows behind.
		const track = await deriveReviewedGroundPlaneTrackFromHistoryV1({ history: { versions: [...versions].reverse() }, evidenceId, caseId, sourceRevision, analysisRevision } as never);
		expect(track).toHaveLength(3);

		await db.transaction(async (tx) => {
			await tx.insert(evidence).values({ id: evidenceId, caseId, title: 'TEST ONLY synthetic walk path source', evidenceType: 'video', hash: sourceRevision, aiAnalysis: { videoAnalysis } } as never);
			await tx.insert(evidenceVersions).values(versions as never);
		});

		const url = `${base}/api/cases/${caseId}/scenes/${sceneId}`;
		const glb = await readFile('static/models/detective-actor-v1.glb');
		const uploaded = await (await fetch(`${url}/assets`, { method: 'POST', headers: { origin: base!, 'content-type': 'model/gltf-binary' }, body: glb })).json();
		expect(uploaded).toMatchObject({ success: true });
		const { assetId, sha256 } = uploaded.data;
		const points = track.map(({ frameIndex, framePtsUs, imagePx, planeM, poseAnnotationRevisionId, status }) => ({ frameIndex, framePtsUs, imagePx, planeM, poseAnnotationRevisionId, status }));
		const binding = { evidenceId, sourceRevision, analysisRevision };
		const manifest = {
			schema: 'parent-atlas.scene-document.v1', sceneId, caseId, status: 'HYPOTHESIS', revision: 1, parentManifestSha256: null,
			createdAt: new Date().toISOString(), coordinateFrame: 'LOCAL_UNCALIBRATED', objects: [], evidenceSources: [],
			animations: [{ clipId, name: 'TEST walk', durationSeconds: 2, frameRate: 30 }],
			evidenceBindings: [{ evidenceId, sourceRevision }],
			videoEventBindings: [{ ...binding, eventId: event.eventId, startMs: event.startMs, endMs: event.endMs, reviewState: 'APPROVED_FOR_SCENE_PROPOSAL', chapter }],
			groundPlaneTrackProposals: [{ ...binding, proposalId, calibrationRevisionId: annotationId, trackId: 'test-track', trackScopeId: 'test-scope',
				status: 'REVIEWED_GROUND_PLANE_PROPOSAL', semantics: 'image_to_measured_plane_only_no_height_or_camera_motion_compensation', points }],
			sceneAnimationBindings: [{ ...binding, clipId, assetId, assetSha256: sha256, assetBytes: glb.length, claimKind: 'SYNTHESIZED_ANIMATION',
				reviewStatus: 'UNREVIEWED_ILLUSTRATION', pathAlgorithm: 'atlas.timed-walk-path.v1', coordinateSpace: 'PREVIEW_LOCAL_Y_UP_METERS',
				eventId: event.eventId, proposalId, calibrationRevisionId: annotationId, startPtsUs: 1_000_000, endPtsUs: 3_000_000, frameRate: 30 }],
			assets: [{ assetId, format: 'GLB', sha256, bytes: glb.length, role: 'DERIVED' }],
			quality: { triangleBudget: null, triangleCount: 0, textureBytes: null, derivedAssetBytes: glb.length, derivedAssetByteBudget: 8 * 1024 * 1024, derivedAssetByteStatus: 'WITHIN_BUDGET', status: 'NOT_ASSESSED' }
		};
		const saved = await fetch(`${url}/revisions`, { method: 'POST', headers: { origin: base!, 'content-type': 'application/json' }, body: JSON.stringify({ commandId: randomUUID(), expectedRevision: 0, manifest }) });
		expect(await saved.json()).toMatchObject({ success: true });

		const reopened = (await (await fetch(`${url}/revisions`)).json()).data.manifest;
		const [clip] = reopened.sceneAnimationBindings;
		const proposal = reopened.groundPlaneTrackProposals.find((candidate: { proposalId: string }) => candidate.proposalId === clip.proposalId);
		expect(clip).toMatchObject({ sourceRevision, pathAlgorithm: 'atlas.timed-walk-path.v1' });
		const path = (source: typeof points) => buildTimedWalkPath(source.map(({ framePtsUs, planeM }) => ({ framePtsUs, x: planeM[0]!, y: 0, z: planeM[1]! })));
		const [before, after] = [path(points), path(proposal.points)];
		for (let time = clip.startPtsUs; time <= clip.endPtsUs; time += 50_000) expect(after.atSourceTime(time)).toEqual(before.atSourceTime(time));
		expect(after.atSourceTime(2_000_000)).toMatchObject({ x: expect.closeTo(2.6, 6), z: expect.closeTo(3, 6) });
		console.log('LIVE_IDS', JSON.stringify({ evidenceId, sceneId, assetId }));
	}, 110_000);
});
