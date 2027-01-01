// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { filterVideoTrackMotionKalmanV1, smoothLinkedVideoFramesKalmanV1 } from './video-track-kalman-v1.js';
import { linkVideoFrameTracksV1 } from './video-track-linker-v1.js';

describe('video track Kalman v1', () => {
	it('smooths image-plane measurements within stable association IDs', () => {
		const result = filterVideoTrackMotionKalmanV1({ trackScopeId: 'run-a', observations: [
			{ trackId: 'track-1', frameIndex: 0, timestampMs: 0, centerPx: [10, 20] },
			{ trackId: 'track-1', frameIndex: 1, timestampMs: 100, centerPx: [12, 22] },
			{ trackId: 'track-1', frameIndex: 2, timestampMs: 200, centerPx: [14, 24] }
		] });
		expect(result.authority).toBe('DERIVED_OBSERVATION_ONLY');
		expect(result.observations.map((x) => x.trackId)).toEqual(['track-1', 'track-1', 'track-1']);
		expect(result.observations[2]!.estimatedCenterPx[0]).toBeGreaterThan(result.observations[1]!.estimatedCenterPx[0]);
		expect(result.observations[2]!.estimatedCenterPx[1]).toBeGreaterThan(result.observations[1]!.estimatedCenterPx[1]);
	});
	it('fails closed on duplicate or reversed timestamps in one track', () => {
		expect(() => filterVideoTrackMotionKalmanV1({ trackScopeId: 'run-a', observations: [
			{ trackId: 'track-1', frameIndex: 1, timestampMs: 100, centerPx: [1, 1] },
			{ trackId: 'track-1', frameIndex: 2, timestampMs: 100, centerPx: [2, 2] }
		] })).toThrow('NON_MONOTONIC_TRACK_OBSERVATIONS:track-1');
	});
	it('keeps linker identities through the filter adapter', () => {
		const linked = linkVideoFrameTracksV1([
			{ frameIndex: 0, timestampMs: 0, objects: [{ label: 'car', confidence: 0.9, bbox: [0, 0, 10, 10] }] },
			{ frameIndex: 1, timestampMs: 100, objects: [{ label: 'car', confidence: 0.9, bbox: [2, 0, 12, 10] }] }
		], 'source-run-v1');
		const output = smoothLinkedVideoFramesKalmanV1({ trackScopeId: 'source-run-v1', frames: linked });
		expect(output.frames.flatMap((f) => f.objects.map((o) => o.trackId))).toEqual(['track-0001', 'track-0001']);
		expect(output.frames[1]!.objects[0]!.kalman.filterState).toBe('DERIVED_IMAGE_PLANE_ESTIMATE');
	});
});
