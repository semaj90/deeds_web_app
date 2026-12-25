import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { projectBoxV1 } from './cutscene-frames-three-v1.js';
import { orbitViewsV1, pinholeV1, projectWithSavedCameraV1 } from './multi-view-scene-three-v1.js';

describe('multi-view scene cameras', () => {
	const views = orbitViewsV1(16);

	it('gives distinct cameras, holds out every eighth view and is the same every time', () => {
		expect(new Set(views.map(({ transform_matrix }) => JSON.stringify(transform_matrix))).size).toBe(48);
		expect(views.filter(({ split }) => split === 'test')).toHaveLength(6);
		expect(orbitViewsV1(16)).toEqual(views);
	});

	it('projects from the saved numbers exactly as the Three.js camera does', () => {
		const points = [[-0.5, 0, 0.3], [0.4, 1.7, -0.2], [0.1, 0.5, 0.6]].map((p) => new THREE.Vector3(...p));
		const camera = new THREE.PerspectiveCamera(45, 800 / 600, 0.1, 100);
		for (const view of views) {
			new THREE.Matrix4().set(...(view.transform_matrix.flat() as Parameters<THREE.Matrix4['set']>)).decompose(camera.position, camera.quaternion, camera.scale);
			camera.updateMatrixWorld(true);
			const expected = projectBoxV1(points, camera, 800, 600)!;
			projectWithSavedCameraV1(points, view, pinholeV1(800, 600, 45)).forEach((value, i) => expect(value).toBeCloseTo(expected[i]!, 6));
		}
	});

	it('rejects a point behind the camera', () => {
		const [x, y, z] = views[0]!.transform_matrix.map((row) => row[3]! * 3);
		expect(() => projectWithSavedCameraV1([new THREE.Vector3(x, y, z)], views[0]!, pinholeV1(800, 600, 45))).toThrow('MULTI_VIEW_POINT_BEHIND_CAMERA');
	});
});
