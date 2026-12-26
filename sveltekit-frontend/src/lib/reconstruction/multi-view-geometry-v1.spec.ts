import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
	measureDistanceV1,
	projectPointV1,
	reprojectionErrorV1,
	triangulatePointV1,
	type MeasurementEndpointV1,
	type Point3V1,
} from './multi-view-geometry-v1.js';
import { orbitViewsV1, pinholeV1, projectWithSavedCameraV1 } from './multi-view-scene-three-v1.js';

const intrinsics = pinholeV1(1280, 720, 50);
const views = orbitViewsV1(4);
const cameras = views.map((view) => ({ ...intrinsics, transform_matrix: view.transform_matrix }));
const target: Point3V1 = [0.4, 0.9, -0.3];
const observe = (point: Point3V1, list = cameras) => list.map((camera) => ({ camera, pixel: projectPointV1(point, camera) }));

describe('multi-view geometry', () => {
	it('projects the same pixel as the existing Three.js owner', () => {
		views.forEach((view, i) => {
			const [left, top] = projectWithSavedCameraV1([new THREE.Vector3(...target)], view, intrinsics);
			const [u, v] = projectPointV1(target, cameras[i]!);
			expect(u).toBeCloseTo(left, 6);
			expect(v).toBeCloseTo(top, 6);
		});
	});

	it('recovers a known point and reports zero error', () => {
		const { point, reprojection } = triangulatePointV1(observe(target));
		point.forEach((value, i) => expect(value).toBeCloseTo(target[i]!, 6));
		expect(reprojection.maxPx).toBeLessThan(1e-6);
	});

	it('shows a shifted detection as reprojection error', () => {
		const observations = observe(target);
		observations[0] = { ...observations[0]!, pixel: [observations[0]!.pixel[0] + 8, observations[0]!.pixel[1]] };
		expect(reprojectionErrorV1(target, observations).perViewPx[0]).toBeCloseTo(8, 6);
		expect(triangulatePointV1(observations).reprojection.rmsPx).toBeGreaterThan(0.5);
		const error = reprojectionErrorV1(target, observations);
		expect(error.rmsPx).toBeCloseTo(8 / Math.sqrt(observations.length), 6);
		expect(error.maxPx).toBeCloseTo(8, 6);
	});

	it('keeps unequal focal lengths apart', () => {
		const stretched = cameras.map((camera) => ({ ...camera, fl_x: camera.fl_x * 1.5 }));
		const { point } = triangulatePointV1(observe(target, stretched));
		point.forEach((value, i) => expect(value).toBeCloseTo(target[i]!, 6));
	});

	it('refuses one camera position and non-finite input', () => {
		const [a] = observe(target);
		expect(() => triangulatePointV1([a!, { camera: a!.camera, pixel: [10, 10] }])).toThrow('GEOMETRY_NO_BASELINE');
		expect(() => reprojectionErrorV1(target, [{ camera: a!.camera, pixel: [NaN, 0] }])).toThrow('GEOMETRY_INPUT_NOT_FINITE');
		expect(() => projectPointV1([0, 0, -Infinity], a!.camera)).toThrow('GEOMETRY_INPUT_NOT_FINITE');
		expect(() => projectPointV1(target, { ...a!.camera, cx: NaN })).toThrow('GEOMETRY_INTRINSICS_INVALID');
	});

	it('refuses one view, parallel rays and a mirrored camera', () => {
		expect(() => triangulatePointV1(observe(target, cameras.slice(0, 1)))).toThrow('GEOMETRY_NEEDS_TWO_VIEWS');
		// one metre to the side along the camera's own x axis, same pixel: parallel rays with a real baseline
		const beside = { ...cameras[0]!, transform_matrix: cameras[0]!.transform_matrix.map((row, i) => (i < 3 ? [...row.slice(0, 3), row[3]! + row[0]!] : [...row])) };
		const [seen] = observe(target, cameras.slice(0, 1));
		expect(() => triangulatePointV1([seen!, { camera: beside, pixel: seen!.pixel }])).toThrow('GEOMETRY_RAYS_NEARLY_PARALLEL');
		const mirrored = { ...cameras[0]!, transform_matrix: cameras[0]!.transform_matrix.map(([a, ...rest]) => [-a!, ...rest]) };
		expect(() => projectPointV1(target, mirrored)).toThrow('GEOMETRY_POSE_NOT_RIGID');
	});

	it('measures only calibrated, evidenced positions', () => {
		const calibrationRevisionId = '11111111-1111-4111-8111-111111111111';
		const end = (position: [number, number, number]): MeasurementEndpointV1 => ({
			position: { space: 'SCENE_GROUND_METERS', position, calibrationRevisionId },
			sigmaM: 0.03,
			sourceClass: 2,
			evidenceRef: 'fixture:synthetic',
			sourceRevision: 'fixture-r1',
		});
		const result = measureDistanceV1(end([1.2, 0, 0.8]), end([4.2, 0, 3.1]));
		expect(result.distanceM).toBeCloseTo(3.78, 3);
		expect(result.sigmaM).toBeCloseTo(0.03 * Math.SQRT2, 9);
		const illustrative: MeasurementEndpointV1 = { ...end([0, 0, 0]), position: { space: 'CAMERA_ILLUSTRATIVE', label: 'illustrative', position: [0, 0, 0] } };
		expect(() => measureDistanceV1(illustrative, illustrative)).toThrow('MEASUREMENT_NEEDS_CALIBRATED_FRAME');
		expect(() => measureDistanceV1({ ...end([0, 0, 0]), sigmaM: 0 }, end([1, 0, 0]))).toThrow('MEASUREMENT_UNCERTAINTY_REQUIRED');
		expect(() => measureDistanceV1({ ...end([0, 0, 0]), sourceClass: 0 }, end([1, 0, 0]))).toThrow('MEASUREMENT_NEEDS_OBSERVED_SOURCE');
		expect(() => measureDistanceV1(end([NaN, 0, 0]), end([1, 0, 0]))).toThrow();
		const otherCalibration = end([1, 0, 0]);
		otherCalibration.position = { space: 'SCENE_GROUND_METERS', position: [1, 0, 0], calibrationRevisionId: '22222222-2222-4222-8222-222222222222' };
		expect(() => measureDistanceV1(end([0, 0, 0]), otherCalibration)).toThrow('SCENE_FRAME_MIXED');
	});
});
