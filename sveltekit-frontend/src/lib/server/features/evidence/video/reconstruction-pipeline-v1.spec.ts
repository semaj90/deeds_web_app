// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { gateReconstructionSourceV1, type ReconstructionSourceIdentityV1 } from './reconstruction-source-identity-v1.js';
import { bindReconstructionSamplesToDecodedPtsV1, planReconstructionSamplingV1 } from './reconstruction-frame-sampling-plan-v1.js';
import { reconstructionTracksFromLinkedFramesV1 } from './reconstruction-track-v1.js';
import { deriveReconstructionMotionV1, reconstructionDepthRecordV1Schema, reconstructionUncertaintyV1Schema } from './reconstruction-depth-motion-v1.js';
import { buildReconstructionSceneManifestV1, verifyReconstructionSceneManifestV1 } from './reconstruction-scene-manifest-v1.js';
import {
	applyReconstructionReviewActionV1,
	createReconstructionReviewV1,
	isReconstructionAdmittedForSceneV1,
	reconstructionReviewStatusV1,
} from './reconstruction-review-gate-v1.js';
import { linkVideoFrameTracksV1 } from './video-track-linker-v1.js';
import type { PoseTrackMotionV1 } from '$lib/shared/pose-track-motion-v1.js';

const evidenceId = '11111111-1111-4111-8111-111111111111';
const caseId = '22222222-2222-4222-8222-222222222222';
const rev = `sha256:${'a'.repeat(64)}`;
const otherRev = `sha256:${'b'.repeat(64)}`;
const analysisRevision = 'video-analysis-v1:test';
const decodedPts = Array.from({ length: 300 }, (_, i) => Math.round((i * 1_000_000) / 30));

function gateInput() {
	return {
		expected: { evidenceId, caseId, sourceRevision: rev },
		evidence: { id: evidenceId, caseId, hash: 'a'.repeat(64), fileUrl: 's3://x/y.mp4', videoCodec: 'av1', durationSeconds: '10.000', frameCount: 300 },
		observedBytesSha256: rev,
		decoder: { hasVideoStream: true, codec: 'AV1', durationSeconds: 10, fps: 0 as number | null, ptsUs: decodedPts },
	};
}

function identity(): ReconstructionSourceIdentityV1 {
	const result = gateReconstructionSourceV1(gateInput());
	if (result.status !== 'ADMITTED') throw new Error(result.blockers.join());
	return result.identity;
}

describe('VR-00 source identity gate', () => {
	it('derives fps from decoded timestamps when the probe reports 0', () => {
		const id = identity();
		expect(id.fpsSource).toBe('DECODED_PTS_AVERAGE');
		expect(id.fps).toBeCloseTo(30, 3);
	});

	it('reports every blocker and admits nothing', () => {
		const input = gateInput();
		const result = gateReconstructionSourceV1({
			...input,
			observedBytesSha256: otherRev,
			evidence: { ...input.evidence, hash: null, durationSeconds: '600' },
			decoder: { ...input.decoder, ptsUs: [] },
		});
		expect(result).toEqual({
			status: 'BLOCKED',
			blockers: ['STORED_HASH_UNAVAILABLE', 'OBSERVED_BYTES_HASH_MISMATCH', 'DURATION_MISMATCH', 'FRAME_TIMESTAMPS_UNAVAILABLE', 'FRAME_RATE_UNAVAILABLE'],
		});
		expect(gateReconstructionSourceV1({ ...input, evidence: null })).toEqual({ status: 'BLOCKED', blockers: ['EVIDENCE_NOT_FOUND'] });
	});
});

describe('VR-01 sampling plan', () => {
	it('plans 20 analysis frames for the 10 s pilot and reuses only same-revision samples', () => {
		const plan = planReconstructionSamplingV1({
			identity: identity(),
			clip: { startPtsUs: 0, durationUs: 10_000_000 },
			motionFps: 10,
			existingSamples: [
				{ lane: 'analysis', sourceRevision: rev, ptsUs: 500_010, artifactSha256: rev },
				{ lane: 'analysis', sourceRevision: otherRev, ptsUs: 1_000_000, artifactSha256: otherRev },
			],
		});
		expect(plan.analysis.samples).toHaveLength(20);
		expect(plan.motion.samples).toHaveLength(100);
		expect(plan.analysis.samples[1]!.reuseArtifactSha256).toBe(rev);
		expect(plan.analysis.samples[2]!.reuseArtifactSha256).toBeNull();
		const bound = bindReconstructionSamplesToDecodedPtsV1(plan.analysis, decodedPts);
		expect(bound).toHaveLength(20);
		expect(bound[1]).toMatchObject({ frameIndex: 15, ptsUs: 500_000 });
	});

	it('caps long clips and rejects a clip past the end', () => {
		const long = { ...identity(), durationUs: 600_000_000 };
		const plan = planReconstructionSamplingV1({ identity: long, clip: { startPtsUs: 0, durationUs: 600_000_000 } });
		expect(plan.analysis.samples).toHaveLength(60);
		expect(plan.analysis.capped).toBe(true);
		expect(plan.motion.samples).toHaveLength(300);
		expect(() => planReconstructionSamplingV1({ identity: identity(), clip: { startPtsUs: 1, durationUs: 10_000_000 } })).toThrow(RangeError);
	});
});

function pipeline() {
	const plan = planReconstructionSamplingV1({ identity: identity(), clip: { startPtsUs: 0, durationUs: 2_000_000 } });
	const samples = bindReconstructionSamplesToDecodedPtsV1(plan.analysis, decodedPts);
	const person = (x: number) => ({ label: 'person', confidence: 0.9, bbox: [x, 0, x + 100, 200] as [number, number, number, number] });
	// Frame 2 of 4 has no detection, so the track has a gap.
	const frames = linkVideoFrameTracksV1(
		samples.map((s, i) => ({ frameIndex: s.frameIndex, timestampMs: Math.round(s.ptsUs / 1000), objects: i === 2 ? [] : [person(i * 10)] })),
		'scope-1',
		{ maxFrameGap: 100 },
	);
	const binding = { evidenceId, sourceRevision: rev, analysisRevision };
	const tracks = reconstructionTracksFromLinkedFramesV1(frames, binding, { id: 'yolo', revision: 'r1' });
	const motion = tracks.map((track) => deriveReconstructionMotionV1({ track, sampledFrameIndexes: samples.map((s) => s.frameIndex) }));
	const manifest = buildReconstructionSceneManifestV1({ caseId, analysisRevision, plan, samples, tracks, motion });
	return { plan, samples, tracks, motion, manifest };
}

describe('VR-03/04/05 track, depth and motion records', () => {
	it('keeps gaps and unknown uncertainty visible', () => {
		const { tracks, motion } = pipeline();
		expect(tracks).toHaveLength(1);
		expect(tracks[0]!.identitySemantics).toBe('NOT_PERSON_REIDENTIFICATION');
		const [first, second, afterGap] = motion[0]!.samples;
		expect(first!.velocityPxPerSecond).toBeNull();
		expect(second!.velocityPxPerSecond).toEqual([20, 0]);
		expect(second!.spansDetectionGap).toBe(false);
		expect(afterGap!.spansDetectionGap).toBe(true);
		expect(afterGap!.jointAnglesDeg).toBeNull();
		expect(afterGap!.positionUncertainty.status).toBe('NOT_ESTIMATED');
		expect(reconstructionUncertaintyV1Schema.safeParse({ status: 'ESTIMATED' }).success).toBe(false);
	});

	it('attaches pose visibility and angles only from the same run and track', () => {
		const { tracks, samples } = pipeline();
		const track = tracks[0]!;
		const pose = {
			evidenceId, sourceRevision: rev, analysisRevision, trackScopeId: track.trackScopeId, trackId: track.trackId,
			samples: [{
				frameIndex: track.samples[0]!.frameIndex, framePtsUs: track.samples[0]!.ptsUs,
				visibility: { visible: 3, occluded: 1, notLabeled: 13 },
				jointAnglesDeg: [{ name: 'left_elbow', degrees: 90, minKeypointConfidence: 0.5 }],
			}],
		} as unknown as PoseTrackMotionV1;
		const sampledFrameIndexes = samples.map((s) => s.frameIndex);
		const record = deriveReconstructionMotionV1({ track, sampledFrameIndexes, pose });
		expect(record.samples[0]!.jointVisibility).toEqual({ visible: 3, occluded: 1, notLabeled: 13 });
		expect(record.samples[1]!.jointVisibility).toBeNull();
		expect(() => deriveReconstructionMotionV1({ track, sampledFrameIndexes, pose: { ...pose, trackId: 'other' } })).toThrow(/same source/);
	});

	it('refuses metric depth', () => {
		const record = {
			schema: 'atlas.reconstruction-depth.v1', evidenceId, sourceRevision: rev, analysisRevision, frameIndex: 0, ptsUs: 0,
			model: { id: 'depth', revision: 'r' }, artifactSha256: rev, width: 2, height: 2,
			uncertainty: { status: 'NOT_ESTIMATED', reason: 'model gives none' }, reviewState: 'UNREVIEWED_PROPOSAL',
			depthType: 'relative_monocular', metric: false,
		};
		expect(reconstructionDepthRecordV1Schema.safeParse(record).success).toBe(true);
		expect(reconstructionDepthRecordV1Schema.safeParse({ ...record, metric: true }).success).toBe(false);
	});
});

describe('VR-07 proposed scene manifest', () => {
	it('is deterministic, unreviewed, has no GLB and detects tampering', () => {
		const { manifest } = pipeline();
		expect(manifest.manifestSha256).toBe(pipeline().manifest.manifestSha256);
		expect(manifest.reviewState).toBe('UNREVIEWED_PROPOSAL');
		expect(manifest.glb).toBeNull();
		expect(manifest.models.map((m) => m.role)).toEqual(['detector', 'tracker']);
		expect(() => verifyReconstructionSceneManifestV1({ ...manifest, caseId: evidenceId })).toThrow(/checksum/);
	});

	it('rejects records from another run or uncited frames', () => {
		const { plan, samples, tracks } = pipeline();
		expect(() => buildReconstructionSceneManifestV1({ caseId, analysisRevision: 'other', plan, samples, tracks })).toThrow(/another source/);
		expect(() => buildReconstructionSceneManifestV1({ caseId, analysisRevision, plan, samples: samples.slice(0, 1), tracks })).toThrow(/sample list/);
	});
});

describe('VR-08 review gate', () => {
	const context = { reviewerUserId: 7, reviewerAuthorizedForCase: true, currentSourceRevision: rev, decidedAt: '2026-12-25T00:00:00.000Z' };
	const setup = () => {
		const { manifest } = pipeline();
		const review = createReconstructionReviewV1(manifest);
		const act = (action: string) => ({ action, manifestSha256: manifest.manifestSha256, sourceRevision: rev });
		return { manifest, review, act };
	};

	it('admits only after explicit open and accept, and revocation removes it', () => {
		const { manifest, review, act } = setup();
		expect(isReconstructionAdmittedForSceneV1(review, manifest, rev)).toBe(false);
		expect(() => applyReconstructionReviewActionV1(review, act('ACCEPT'), context)).toThrow('ILLEGAL_TRANSITION');
		const open = applyReconstructionReviewActionV1(review, act('OPEN_REVIEW'), context);
		const accepted = applyReconstructionReviewActionV1(open, act('ACCEPT'), context);
		expect(isReconstructionAdmittedForSceneV1(accepted, manifest, rev)).toBe(true);
		expect(isReconstructionAdmittedForSceneV1(accepted, manifest, otherRev)).toBe(false);
		const revoked = applyReconstructionReviewActionV1(accepted, act('REVOKE'), context);
		expect(reconstructionReviewStatusV1(revoked)).toBe('REJECTED');
		expect(review.history).toHaveLength(0);
	});

	it('rejects client-asserted review state, unauthorized reviewers and stale sources', () => {
		const { review, act } = setup();
		expect(() => applyReconstructionReviewActionV1(review, { ...act('OPEN_REVIEW'), reviewState: 'REVIEWED' }, context)).toThrow('INVALID_ACTION');
		expect(() => applyReconstructionReviewActionV1(review, act('OPEN_REVIEW'), { ...context, reviewerUserId: 0 })).toThrow('REVIEWER_REQUIRED');
		expect(() => applyReconstructionReviewActionV1(review, act('OPEN_REVIEW'), { ...context, reviewerAuthorizedForCase: false })).toThrow('NOT_AUTHORIZED');
		expect(() => applyReconstructionReviewActionV1(review, act('OPEN_REVIEW'), { ...context, currentSourceRevision: otherRev })).toThrow('STALE_SOURCE');
	});
});
