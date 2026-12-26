/**
 * VR-04 depth/mask records and VR-05 motion records. No inference happens here: depth and mask
 * records describe artifacts a producer already wrote; motion is arithmetic over tracks and, when
 * supplied, the existing pose-motion derivation (`$lib/shared/pose-track-motion-v1`).
 */
import { z } from 'zod';
import type { PoseTrackMotionV1 } from '$lib/shared/pose-track-motion-v1.js';
import { reconstructionBindingShape, reconstructionModelRefSchema, reconstructionPtsUsSchema, reconstructionRevisionSchema, sameReconstructionBindingV1 } from './reconstruction-common-v1.js';
import { reconstructionTrackV1Schema, type ReconstructionTrackV1 } from './reconstruction-track-v1.js';

/** An absent estimate is stated as absent. A detector score is not a measurement error. */
export const reconstructionUncertaintyV1Schema = z.discriminatedUnion('status', [
	z.object({ status: z.literal('NOT_ESTIMATED'), reason: z.string().min(1).max(256) }).strict(),
	z.object({ status: z.literal('ESTIMATED'), value: z.number().finite().nonnegative(), unit: z.enum(['px', 'px_per_s', 'deg', 'relative_depth']), method: z.string().min(1).max(256) }).strict(),
]);
export type ReconstructionUncertaintyV1 = z.infer<typeof reconstructionUncertaintyV1Schema>;

const rasterShape = {
	...reconstructionBindingShape,
	frameIndex: z.number().int().nonnegative(),
	ptsUs: reconstructionPtsUsSchema,
	model: reconstructionModelRefSchema,
	artifactSha256: reconstructionRevisionSchema,
	width: z.number().int().positive(),
	height: z.number().int().positive(),
	uncertainty: reconstructionUncertaintyV1Schema,
	reviewState: z.literal('UNREVIEWED_PROPOSAL'),
};

export const reconstructionDepthRecordV1Schema = z.object({
	schema: z.literal('atlas.reconstruction-depth.v1'),
	...rasterShape,
	depthType: z.literal('relative_monocular'),
	metric: z.literal(false),
}).strict();
export type ReconstructionDepthRecordV1 = z.infer<typeof reconstructionDepthRecordV1Schema>;

export const reconstructionMaskRecordV1Schema = z.object({
	schema: z.literal('atlas.reconstruction-person-mask.v1'),
	...rasterShape,
	/** null when the mask was not associated with a track. */
	trackId: z.string().min(1).max(128).nullable(),
	score: z.number().min(0).max(1).nullable(),
}).strict();
export type ReconstructionMaskRecordV1 = z.infer<typeof reconstructionMaskRecordV1Schema>;

export interface ReconstructionMotionSampleV1 {
	frameIndex: number;
	ptsUs: number;
	centerPx: [number, number];
	/** null for the first sample of a track. */
	displacementPx: [number, number] | null;
	velocityPxPerSecond: [number, number] | null;
	elapsedUs: number | null;
	/** True when the interval skips sampled frames in which the track was not detected. */
	spansDetectionGap: boolean;
	detectionConfidence: number;
	jointVisibility: { visible: number; occluded: number; notLabeled: number } | null;
	jointAnglesDeg: Array<{ name: string; degrees: number; minKeypointConfidence: number }> | null;
	positionUncertainty: ReconstructionUncertaintyV1;
}

export interface ReconstructionMotionRecordV1 {
	schema: 'atlas.reconstruction-motion.v1';
	evidenceId: string;
	sourceRevision: string;
	analysisRevision: string;
	trackScopeId: string;
	trackId: string;
	status: 'UNREVIEWED_DERIVED_MEASUREMENT';
	coordinateSpace: 'source_pixel';
	cameraMotionCompensated: false;
	worldCalibrated: false;
	samples: ReconstructionMotionSampleV1[];
}

export function deriveReconstructionMotionV1(input: {
	track: ReconstructionTrackV1;
	/** Every sampled frame index of the run, so missed detections are visible as gaps. */
	sampledFrameIndexes: readonly number[];
	pose?: PoseTrackMotionV1 | null;
}): ReconstructionMotionRecordV1 {
	const track = reconstructionTrackV1Schema.parse(input.track);
	const sampled = [...input.sampledFrameIndexes].sort((a, b) => a - b);
	const pose = input.pose ?? null;
	if (pose && (!sameReconstructionBindingV1(pose, track) || pose.trackId !== track.trackId || pose.trackScopeId !== track.trackScopeId)) {
		throw new RangeError('Pose motion must belong to the same source, run and track.');
	}
	const poseByFrame = new Map((pose?.samples ?? []).map((sample) => [sample.frameIndex, sample]));
	const samples = track.samples.map((sample, i): ReconstructionMotionSampleV1 => {
		if (!sampled.includes(sample.frameIndex)) throw new RangeError('Track references a frame outside the sampled set.');
		const centerPx: [number, number] = [(sample.bboxPx[0] + sample.bboxPx[2]) / 2, (sample.bboxPx[1] + sample.bboxPx[3]) / 2];
		const previous = track.samples[i - 1];
		const previousCenter: [number, number] | null = previous
			? [(previous.bboxPx[0] + previous.bboxPx[2]) / 2, (previous.bboxPx[1] + previous.bboxPx[3]) / 2]
			: null;
		const elapsedUs = previous ? sample.ptsUs - previous.ptsUs : null;
		const displacementPx: [number, number] | null = previousCenter ? [centerPx[0] - previousCenter[0], centerPx[1] - previousCenter[1]] : null;
		const poseSample = poseByFrame.get(sample.frameIndex);
		if (poseSample && Math.abs(poseSample.framePtsUs - sample.ptsUs) >= 1000) {
			throw new RangeError('Pose and track timestamps disagree for the same frame.');
		}
		return {
			frameIndex: sample.frameIndex,
			ptsUs: sample.ptsUs,
			centerPx,
			displacementPx,
			velocityPxPerSecond: displacementPx && elapsedUs
				? [(displacementPx[0] * 1_000_000) / elapsedUs, (displacementPx[1] * 1_000_000) / elapsedUs]
				: null,
			elapsedUs,
			spansDetectionGap: previous ? sampled.indexOf(sample.frameIndex) - sampled.indexOf(previous.frameIndex) > 1 : false,
			detectionConfidence: sample.detectionConfidence,
			jointVisibility: poseSample ? { ...poseSample.visibility } : null,
			jointAnglesDeg: poseSample ? poseSample.jointAnglesDeg.map((angle) => ({ ...angle })) : null,
			positionUncertainty: { status: 'NOT_ESTIMATED', reason: 'detector score is not calibrated position error' },
		};
	});
	return {
		schema: 'atlas.reconstruction-motion.v1',
		evidenceId: track.evidenceId,
		sourceRevision: track.sourceRevision,
		analysisRevision: track.analysisRevision,
		trackScopeId: track.trackScopeId,
		trackId: track.trackId,
		status: 'UNREVIEWED_DERIVED_MEASUREMENT',
		coordinateSpace: 'source_pixel',
		cameraMotionCompensated: false,
		worldCalibrated: false,
		samples,
	};
}
