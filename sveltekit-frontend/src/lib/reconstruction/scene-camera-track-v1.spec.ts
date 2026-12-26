import { describe, expect, it } from 'vitest';
import { PerspectiveCamera, Vector3 } from 'three';
import { applySceneCameraPoseV1, resolveSceneCameraCueV1, sampleSceneCameraTrackV1, sceneCameraTrackV1Schema, type SceneCameraTrackV1 } from './scene-camera-cue-v1.js';

const track: SceneCameraTrackV1 = {
	beatId: 'beat-1',
	keyframes: [
		{ t: 1000, position: [0, 0, 0], lookAt: [0, 0, -1], fov: 40 },
		{ t: 3000, position: [2, 0, 0], lookAt: [0, 0, -1], fov: 60 }
	]
};

describe('scene camera track v1', () => {
	it('samples 600 frames for 20 s at 30 fps and holds the end poses', () => {
		const frames = sampleSceneCameraTrackV1(track, 20_000);
		expect(frames).toHaveLength(600);
		expect(frames[0]!.position).toEqual([0, 0, 0]);
		expect(frames[599]!.position).toEqual([2, 0, 0]);
	});

	it('interpolates linearly between keyframes and is deterministic', () => {
		const frames = sampleSceneCameraTrackV1(track, 4000);
		expect(frames[60]!.position[0]).toBeCloseTo(1);
		expect(frames[60]!.fov).toBeCloseTo(50);
		expect(sampleSceneCameraTrackV1(track, 4000)).toEqual(frames);
	});

	it('rejects unordered keyframes and unknown fields', () => {
		const [a, b] = track.keyframes;
		expect(sceneCameraTrackV1Schema.safeParse({ beatId: 'b', keyframes: [b, a] }).success).toBe(false);
		expect(sceneCameraTrackV1Schema.safeParse({ ...track, model: 'x' }).success).toBe(false);
	});
});

describe('camera track cue', () => {
	const cameraTrack: SceneCameraTrackV1 = { beatId: 'beat-1', keyframes: [
		{ t: 0, position: [0, 10, 10], lookAt: [0, 0, 0], fov: 40 },
		{ t: 1000, position: [10, 10, 10], lookAt: [2, 0, 0], fov: 60 }
	] };
	const event = { startMs: 5000, endMs: 8000, cameraTrack, cameraPreset: 'top-down' as const };

	it('poses relative to the event start and only while the event is active', () => {
		expect(resolveSceneCameraCueV1([event], 4999)).toEqual({ preset: null, conflict: false });
		expect(resolveSceneCameraCueV1([event], 5500).pose).toEqual({ position: [5, 10, 10], lookAt: [1, 0, 0], fov: 50 });
		expect(resolveSceneCameraCueV1([event], 7000).pose?.position).toEqual([10, 10, 10]);
		expect(resolveSceneCameraCueV1([event], 8000).pose).toBeUndefined();
	});

	it('falls back to the manual view when another event also cues the camera', () => {
		for (const other of [event, { startMs: 5000, endMs: 8000, cameraPreset: 'isometric' as const }]) {
			expect(resolveSceneCameraCueV1([event, other], 5500)).toEqual({ preset: null, conflict: true });
		}
	});

	it('drives a three.js camera and orbit target', () => {
		const camera = new PerspectiveCamera(48, 1, 0.1, 100);
		const target = new Vector3();
		applySceneCameraPoseV1(camera, target, resolveSceneCameraCueV1([event], 5500).pose!);
		expect(camera.position.toArray()).toEqual([5, 10, 10]);
		expect(target.toArray()).toEqual([1, 0, 0]);
		expect(camera.fov).toBe(50);
		const forward = camera.getWorldDirection(new Vector3());
		expect(forward.distanceTo(target.clone().sub(camera.position).normalize())).toBeLessThan(1e-6);
		applySceneCameraPoseV1(camera, target, { position: [0, 20, 0], lookAt: [0, 0, 0], fov: 50 });
		expect(camera.getWorldDirection(new Vector3()).y).toBeCloseTo(-1, 6);
	});
});
