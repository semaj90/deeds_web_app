import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { closestMotionTimeAtScreenV1 } from './scene-motion-drag-v1.js';
import { createMotionSamplerV1, motionBindingV1 } from './scene-motion-v1.js';

describe('direct object drag along an authored motion path', () => {
	it('uses piecewise inverse distance-to-time mapping for pointMs anchors', () => {
		const binding = motionBindingV1('motion/sedan-01', 'vehicle', [[0, 0, 0], [5, 0, 0], [10, 0, 0]], 1000, 11000);
		binding.path.pointMs = [3000, 9000, null];
		const sampler = createMotionSamplerV1(binding);
		expect(sampler.timeAtDistance(0)).toBe(3000);
		expect(sampler.timeAtDistance(2.5)).toBe(6000);
		expect(sampler.timeAtDistance(7.5)).toBe(10000);
	});

	it('maps the closest projected path segment to its authored timeline time', () => {
		const binding = motionBindingV1('motion/sedan-01', 'vehicle', [[-8, 0, 0], [8, 0, 0]], 0, 16000);
		const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 100);
		camera.position.set(0, 0, 12);
		camera.lookAt(0, 0, 0);
		camera.updateProjectionMatrix();
		const hit = closestMotionTimeAtScreenV1({
			binding, camera, viewport: { left: 100, top: 50, width: 400, height: 400 }, clientX: 350, clientY: 250
		});
		expect(hit).not.toBeNull();
		expect(hit!.timeMs).toBeCloseTo(9400, -1);
		expect(hit!.distancePixels).toBeLessThan(1);
	});

	it('returns null for an invalid or empty viewport', () => {
		const binding = motionBindingV1('motion/sedan-01', 'vehicle', [[0, 0, 0], [1, 0, 0]], 0, 1000);
		const camera = new THREE.PerspectiveCamera();
		expect(closestMotionTimeAtScreenV1({ binding, camera, viewport: { left: 0, top: 0, width: 0, height: 100 }, clientX: 0, clientY: 0 })).toBeNull();
	});
});
