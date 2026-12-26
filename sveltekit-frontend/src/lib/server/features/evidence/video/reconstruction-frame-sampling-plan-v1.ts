/**
 * VR-01 sampling plan. Computes timestamps only; FFmpeg decoding stays in the existing
 * durable video worker (which already caps analysis at 60 frames and motion at 300).
 */
import { reconstructionChecksumV1 } from './reconstruction-common-v1.js';
import type { ReconstructionSourceIdentityV1 } from './reconstruction-source-identity-v1.js';

export const RECONSTRUCTION_SAMPLING_POLICY_V1 = 'atlas.reconstruction-clip-sampling.v1' as const;
export const RECONSTRUCTION_MAX_ANALYSIS_SAMPLES_V1 = 60;
export const RECONSTRUCTION_MAX_MOTION_SAMPLES_V1 = 300;

export interface ReconstructionExistingSampleV1 {
	lane: 'analysis' | 'motion';
	sourceRevision: string;
	ptsUs: number;
	artifactSha256: string;
}

export interface ReconstructionPlannedSampleV1 {
	sampleIndex: number;
	/** Requested time on the original source timeline. The decoded frame PTS may differ. */
	requestedPtsUs: number;
	clipTimeUs: number;
	/** An existing keyframe or motion tile within tolerance, so it need not be decoded again. */
	reuseArtifactSha256: string | null;
}

export interface ReconstructionSamplingLaneV1 {
	requestedFps: number;
	effectiveFps: number;
	capped: boolean;
	samples: ReconstructionPlannedSampleV1[];
}

export interface ReconstructionSamplingPlanV1 {
	policy: typeof RECONSTRUCTION_SAMPLING_POLICY_V1;
	evidenceId: string;
	sourceRevision: string;
	clip: { startPtsUs: number; durationUs: number };
	analysis: ReconstructionSamplingLaneV1;
	motion: ReconstructionSamplingLaneV1;
	planSha256: string;
}

function planLane(
	clip: { startPtsUs: number; durationUs: number },
	requestedFps: number,
	maxSamples: number,
	existing: ReconstructionExistingSampleV1[],
): ReconstructionSamplingLaneV1 {
	if (!Number.isFinite(requestedFps) || requestedFps <= 0) throw new RangeError('Sampling rate must be positive.');
	const durationSeconds = clip.durationUs / 1_000_000;
	const effectiveFps = Math.min(requestedFps, maxSamples / durationSeconds);
	const count = Math.max(1, Math.min(maxSamples, Math.floor(durationSeconds * effectiveFps + 1e-9)));
	const toleranceUs = 500_000 / effectiveFps / 2;
	const samples = Array.from({ length: count }, (_, sampleIndex) => {
		const clipTimeUs = Math.round((sampleIndex * 1_000_000) / effectiveFps);
		const requestedPtsUs = clip.startPtsUs + clipTimeUs;
		const nearest = existing
			.map((sample) => ({ sample, delta: Math.abs(sample.ptsUs - requestedPtsUs) }))
			.filter((entry) => entry.delta <= toleranceUs)
			.sort((a, b) => a.delta - b.delta || a.sample.ptsUs - b.sample.ptsUs)[0];
		return { sampleIndex, requestedPtsUs, clipTimeUs, reuseArtifactSha256: nearest?.sample.artifactSha256 ?? null };
	});
	return { requestedFps, effectiveFps, capped: effectiveFps < requestedFps, samples };
}

export function planReconstructionSamplingV1(input: {
	identity: ReconstructionSourceIdentityV1;
	clip: { startPtsUs: number; durationUs: number };
	analysisFps?: number;
	motionFps?: number;
	existingSamples?: readonly ReconstructionExistingSampleV1[];
}): ReconstructionSamplingPlanV1 {
	const { identity, clip } = input;
	if (!Number.isSafeInteger(clip.startPtsUs) || !Number.isSafeInteger(clip.durationUs) || clip.startPtsUs < 0 || clip.durationUs <= 0) {
		throw new RangeError('Clip needs a non-negative start and a positive duration in microseconds.');
	}
	if (clip.startPtsUs + clip.durationUs > identity.durationUs) throw new RangeError('Clip extends past the source duration.');
	// Cached samples from another revision of the file are never reused.
	const existing = (input.existingSamples ?? []).filter((sample) => sample.sourceRevision === identity.sourceRevision);
	// A rate above the source frame rate would request the same decoded frame twice.
	const analysisFps = Math.min(input.analysisFps ?? 2, identity.fps);
	const motionFps = Math.min(input.motionFps ?? 2, identity.fps);
	const body = {
		policy: RECONSTRUCTION_SAMPLING_POLICY_V1,
		evidenceId: identity.evidenceId,
		sourceRevision: identity.sourceRevision,
		clip: { startPtsUs: clip.startPtsUs, durationUs: clip.durationUs },
		analysis: planLane(clip, analysisFps, RECONSTRUCTION_MAX_ANALYSIS_SAMPLES_V1, existing.filter((s) => s.lane === 'analysis')),
		motion: planLane(clip, motionFps, RECONSTRUCTION_MAX_MOTION_SAMPLES_V1, existing.filter((s) => s.lane === 'motion')),
	};
	return { ...body, planSha256: reconstructionChecksumV1(body) };
}

/**
 * Bind planned times to decoded frames: nearest presentation timestamp, one sample per frame.
 * `decodedPtsUs` must be the full ordered decoder list, so its position is the source frame index.
 */
export function bindReconstructionSamplesToDecodedPtsV1(
	lane: ReconstructionSamplingLaneV1,
	decodedPtsUs: readonly number[],
): Array<{ sampleIndex: number; frameIndex: number; ptsUs: number; offsetUs: number }> {
	if (!decodedPtsUs.length || decodedPtsUs.some((v, i) => !Number.isSafeInteger(v) || v < 0 || (i > 0 && v <= decodedPtsUs[i - 1]!))) {
		throw new RangeError('Decoded timestamps must be a strictly increasing list.');
	}
	const used = new Set<number>();
	let cursor = 0;
	return lane.samples.flatMap((sample) => {
		const target = sample.requestedPtsUs;
		while (cursor + 1 < decodedPtsUs.length && Math.abs(decodedPtsUs[cursor + 1]! - target) <= Math.abs(decodedPtsUs[cursor]! - target)) cursor += 1;
		if (used.has(cursor)) return [];
		used.add(cursor);
		return [{ sampleIndex: sample.sampleIndex, frameIndex: cursor, ptsUs: decodedPtsUs[cursor]!, offsetUs: decodedPtsUs[cursor]! - target }];
	});
}
