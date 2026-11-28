import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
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
