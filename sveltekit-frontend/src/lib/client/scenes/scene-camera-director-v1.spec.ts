import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
	evaluateSceneCameraTrackAtSourceTimeV1,
	makeBillboard,
	SceneCameraDirectorV1,
	typewriterAtSourceTime,
} from './scene-camera-director-v1.js';

describe('scene-camera-director-v1', () => {
	it('prevents SOURCE_LOCKED from silently switching to TIMELINE_CINEMATIC and labels uncalibrated poses', () => {
		const cam = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 100);
		const director = new SceneCameraDirectorV1('ORBIT_EDITOR', [
			{ zoneId: 'hallway', position: [0, 2, 5], target: [0, 1, 0] },
		]);

		director.applySourceLockedPose(cam, {
			position: [1, 2, 3],
			target: [0, 1, 0],
			calibrated: false,
			label: 'cam_hallway_01',
		});
		expect(director.state.policy).toBe('SOURCE_LOCKED');
		expect(director.state.sourcePoseLabel).toBe('UNCALIBRATED:cam_hallway_01');
		expect(() => director.setPolicy('TIMELINE_CINEMATIC')).toThrow('SOURCE_LOCKED_CANNOT_SILENTLY_SWITCH_TO_CINEMATIC');

		director.setPolicy('TIMELINE_CINEMATIC', { allowExitSourceLock: true });
		expect(director.state.policy).toBe('TIMELINE_CINEMATIC');
	});

	it('evaluates deterministic typewriter text and billboard sprite properties', () => {
		expect(typewriterAtSourceTime('Hello', 1000, 1000, 40)).toBe('');
		expect(typewriterAtSourceTime('Hello', 1080, 1000, 40)).toBe('He');
		expect(typewriterAtSourceTime('Hello', 900, 1000, 40)).toBe('');
		expect(typewriterAtSourceTime('Hello', 2000, 1000, 40)).toBe('Hello');

		const tex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
		const sprite = makeBillboard(tex, 1.2, 1.6);
		expect(sprite.scale.x).toBeCloseTo(1.2);
		expect(sprite.scale.y).toBeCloseTo(1.6);
		expect(sprite.center.y).toBe(0);
	});
});

describe('camera position path (MAT-02)', () => {
	const pose = { quaternion: [0, 0, 0, 1] as const, fovDeg: 50 };
	const keyframes = [
		{ sourceTimeUs: 1_000_000, position: [0, 2, 0] as const, ...pose },
		{ sourceTimeUs: 2_000_000, position: [4, 2, 0] as const, ...pose },
		{ sourceTimeUs: 5_000_000, position: [4, 2, 6] as const, ...pose }
	];
	const at = (time: number, positionPath?: 'linear' | 'catmull-rom') =>
		evaluateSceneCameraTrackAtSourceTimeV1({ clockId: 'c', sourceRevision: 'r', keyframes, positionPath }, 'c', time).position;

	it('keeps straight lines when a track does not ask for a curve', () => {
		expect(at(1_500_000)).toEqual([2, 2, 0]);
		expect(at(1_500_000, 'linear')).toEqual([2, 2, 0]);
	});

	it('curves through every keyframe at its own time with no speed jump at uneven gaps', () => {
		for (const frame of keyframes) at(frame.sourceTimeUs, 'catmull-rom').forEach((v, i) => expect(v).toBeCloseTo(frame.position[i]!, 9));
		expect(at(1_500_000, 'catmull-rom')[2]).not.toBeCloseTo(0, 3);
		const [before, middle, after] = [1_999_000, 2_000_000, 2_001_000].map((time) => at(time, 'catmull-rom'));
		for (const axis of [0, 1, 2]) expect(after![axis]! - middle![axis]!).toBeCloseTo(middle![axis]! - before![axis]!, 4);
		expect(at(1_500_000, 'catmull-rom')).toEqual(at(1_500_000, 'catmull-rom'));
	});
});
