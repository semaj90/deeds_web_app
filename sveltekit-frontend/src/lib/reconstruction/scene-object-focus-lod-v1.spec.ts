import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
	estimateProjectedHeightPixelsV1,
	focusSceneObjectV1,
	resolveInspectionMovementPolicyV1,
	selectProjectedScreenLodV1
} from './scene-object-focus-lod-v1.js';

describe('scene-object-focus-lod-v1', () => {
	it('frames a Three.js mesh via Box3 + frameBoundingBoxV1 without mutating recorded object transform', () => {
		const mesh = new THREE.Mesh(new THREE.BoxGeometry(1.2, 1.8, 0.8), new THREE.MeshBasicMaterial());
		mesh.position.set(2, 0.9, -3);
		const before = mesh.position.toArray();

		const res = focusSceneObjectV1(mesh, { mode: 'evidence-inspection', view: 'front', fov: 45, aspect: 16 / 9 });
		expect(res.movesTarget).toBe('camera');
		expect(res.mutatesRecordedScene).toBe(false);
		expect(mesh.position.toArray()).toEqual(before);
		expect(res.shot.lookAt[0]).toBeCloseTo(2, 4);
		expect(res.shot.lookAt[1]).toBeCloseTo(0.9, 4);
		expect(res.shot.lookAt[2]).toBeCloseTo(-3, 4);
		expect(res.shot.position[2]).toBeGreaterThan(-3);

		expect(resolveInspectionMovementPolicyV1('inspect-asset')).toEqual({
			movesTarget: 'presentation-copy',
			mutatesRecordedScene: false
		});
		expect(resolveInspectionMovementPolicyV1('edit-object')).toEqual({
			movesTarget: 'draft-object',
			mutatesRecordedScene: true
		});

		mesh.geometry.dispose();
		(mesh.material as THREE.Material).dispose();
	});

	it('selects screen-space LOD tiers with hysteresis to prevent boundary thrashing', () => {
		expect(selectProjectedScreenLodV1(480)).toBe('lod0_detail');
		expect(selectProjectedScreenLodV1(256)).toBe('lod1_medium');
		expect(selectProjectedScreenLodV1(64)).toBe('lod2_lowpoly');
		expect(selectProjectedScreenLodV1(16)).toBe('lod3_impostor');
		expect(selectProjectedScreenLodV1(2)).toBe('culled');

		// Hysteresis holds lod0_detail at 380 px (within 10% below 400 px), drops below 360 px.
		expect(selectProjectedScreenLodV1(380, 'lod0_detail', 0.1)).toBe('lod0_detail');
		expect(selectProjectedScreenLodV1(350, 'lod0_detail', 0.1)).toBe('lod1_medium');

		// 1.8m object at 3.5m distance, 45 deg FOV, 1080p viewport -> ~670 px (~62% frame height)
		const px = estimateProjectedHeightPixelsV1(1.8, 3.5, 45, 1080);
		expect(px).toBeGreaterThan(650);
		expect(px).toBeLessThan(690);
	});
});
