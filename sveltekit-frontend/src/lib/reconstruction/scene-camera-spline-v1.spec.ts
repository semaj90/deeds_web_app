// @vitest-environment node
import { Box3, OrthographicCamera, PerspectiveCamera, Quaternion, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import {
	CAMERA_SPLINE_MAX_BYTES_V1, SUGGESTED_VIEWS_V1, applyEvaluatedCameraV1, cameraKeyTimeV1, cameraPathSamplerV1,
	cameraPointFromViewV1, frameBoundingBoxV1, parseCameraSplineV1, serializeCameraSplineV1,
	splineFromKeyframesV1, splineToCameraTrackV1, timedCameraPointsV1, type CameraSplinePointV1
} from './scene-camera-spline-v1.js';
import { ENCODER_TRACK_V1, isKeyTimeV1 } from './scene-encoder-keyframes-v1.js';
import { initialEncoderSettingsV1, lockSceneV1 } from './scene-encoder-project-v1.js';

const points: CameraSplinePointV1[] = [
	{ position: [10, 5, 0], lookAt: [0, 0, 0], fov: 40 },
	{ position: [0, 6, 10], lookAt: [0, 1, 0] },
	{ position: [-10, 7, 0], lookAt: [0, 0, 0], fov: 60 }
];
const doc = (rows: unknown) => JSON.stringify({ schema: 'scene-camera-spline-v1', points: rows });

describe('camera spline', () => {
	it('round-trips JSON', () => {
		expect(parseCameraSplineV1(serializeCameraSplineV1(points))).toEqual(points);
		expect(parseCameraSplineV1(serializeCameraSplineV1(splineFromKeyframesV1(ENCODER_TRACK_V1.keyframes)))).toHaveLength(4);
	});

	it('rejects bad, oversized and unbounded input', () => {
		expect(() => parseCameraSplineV1('{')).toThrow('not valid JSON');
		expect(() => parseCameraSplineV1(' '.repeat(CAMERA_SPLINE_MAX_BYTES_V1 + 1))).toThrow('64 KiB');
		expect(() => parseCameraSplineV1(doc([points[0]]))).toThrow('points');
		expect(() => parseCameraSplineV1(doc(Array(17).fill(points[0])))).toThrow('points');
		for (const bad of [
			{ position: [501, 0, 0], lookAt: [0, 0, 0] },
			{ position: [1, 1, 1], lookAt: [1, 1, 1] },
			{ position: [1, 1, null], lookAt: [0, 0, 0] },
			{ position: [1, 1, 1], lookAt: [0, 0, 0], fov: 5 },
			{ position: [1, 1, 1], lookAt: [0, 0, 0], extra: 1 }
		]) expect(() => parseCameraSplineV1(doc([points[0], bad]))).toThrow('Invalid camera spline');
		// JSON can spell an infinite number.
		expect(() => parseCameraSplineV1(doc([points[0], points[1]]).replace('[10,', '[1e999,'))).toThrow();
	});

	it('lands on every keyframe at its own time, on a curve in between', () => {
		const timed = points.map((p, i) => ({ ...p, t: [0, 1000, 8000][i]! }));
		const at = cameraPathSamplerV1(timed);
		timed.forEach((p, i) => {
			expect(at(p.t).position).toEqual(p.position);
			expect(at(p.t)).toMatchObject({ keyIndex: i, fov: p.fov ?? 45, near: 0.1, far: 500, projection: 'perspective' });
		});
		// Each segment runs on its own clock, not by arc length.
		expect(at(500)).not.toEqual(at(499));
		expect(at(500).keyIndex).toBe(0);
		expect(at(-1)).toEqual(at(0));
		expect(at(9000)).toEqual(at(8000));
	});

	it('spreads untimed points over the clip and refuses mixed or late times', () => {
		expect(timedCameraPointsV1(points, 20000).map((p) => p.t)).toEqual([0, 10000, 20000]);
		expect(() => timedCameraPointsV1([{ ...points[0]!, t: 0 }, points[1]!])).toThrow();
		expect(() => timedCameraPointsV1([{ ...points[0]!, t: 0 }, { ...points[1]!, t: 9000 }])).toThrow('past the end');
		expect(() => parseCameraSplineV1(doc([{ ...points[0], t: 5 }, { ...points[1], t: 5 }]))).toThrow('increasing');
		// A 24 fps key is stored floored, and its frame still reads it exactly.
		const key = cameraKeyTimeV1(1041.7, 24);
		const at = cameraPathSamplerV1([{ ...points[0]!, t: 0 }, { ...points[1]!, t: key }, { ...points[2]!, t: 8000 }]);
		expect([key, at((25 * 1000) / 24).position]).toEqual([1041, points[1]!.position]);
	});

	it('slerps orientation, including roll', () => {
		const roll = Math.SQRT1_2;
		const at = cameraPathSamplerV1([
			{ position: [0, 0, 5], lookAt: [0, 0, 0], quaternion: [0, 0, 0, 1], t: 0 },
			{ position: [0, 1, 5], lookAt: [0, 0, 0], quaternion: [0, 0, roll, roll], t: 8000 }
		]);
		const expected = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), Math.PI / 4);
		expect(Math.abs(new Quaternion(...at(4000).quaternion).dot(expected))).toBeCloseTo(1, 10);
	});

	it('converts to on-grid encoder keys that keep every point', () => {
		for (const durationMs of [8000, 13000, 20000]) {
			const { keyframes } = splineToCameraTrackV1(points, durationMs);
			expect(keyframes.length).toBeLessThanOrEqual(16);
			expect(keyframes.at(-1)!.t).toBe(durationMs);
			expect(keyframes.every((k) => isKeyTimeV1(k.t, durationMs))).toBe(true);
			for (const p of timedCameraPointsV1(points, durationMs)) {
				expect(keyframes.find((k) => k.t === p.t)!.position).toEqual(p.position);
			}
		}
		for (let n = 2; n <= 16; n++) {
			const many = Array.from({ length: n }, (_, i): CameraSplinePointV1 => ({ position: [i, 5, 9], lookAt: [0, 0, 0] }));
			expect(splineToCameraTrackV1(many).keyframes.length).toBeLessThanOrEqual(16);
		}
		const tooClose = [
			{ ...points[0]!, t: 0 },
			{ ...points[1]!, t: 10 },
			{ ...points[2]!, t: 8000 }
		];
		expect(() => splineToCameraTrackV1(tooClose)).toThrow('closer than one 30 fps key step');
		expect(() => splineToCameraTrackV1(points, 7000)).toThrow();
		expect(() => splineToCameraTrackV1(points, 21000)).toThrow();
	});

	it('produces a track the project schema accepts at 20 s', async () => {
		const camera = splineToCameraTrackV1(points, 20000);
		const lock = await lockSceneV1({ ...initialEncoderSettingsV1(), durationMs: 20000, camera, easing: 'linear', frame: 599 });
		expect(lock.manifest.durationMs).toBe(20000);
	});

	it('reads the current view and applies it back for the export size', () => {
		const camera = new PerspectiveCamera(50);
		camera.position.set(1.00004, 2, 3);
		camera.lookAt(0, 1, 0);
		const point = cameraPointFromViewV1(camera, new Vector3(0, 1, 0));
		expect(point).toMatchObject({ position: [1, 2, 3], lookAt: [0, 1, 0], fov: 50, projection: 'perspective' });
		const target = new PerspectiveCamera();
		applyEvaluatedCameraV1(target, cameraPathSamplerV1([point])(0), 1280, 720);
		expect(target.aspect).toBeCloseTo(16 / 9);
		expect(Math.abs(target.quaternion.dot(camera.quaternion))).toBeCloseTo(1, 5);
		const ortho = new OrthographicCamera(-4, 4, 3, -3);
		ortho.zoom = 2;
		ortho.position.set(0, 0, 9);
		expect(cameraPointFromViewV1(ortho, new Vector3())).toMatchObject({ projection: 'orthographic', orthoHeight: 3 });
		expect(() => applyEvaluatedCameraV1(ortho, cameraPathSamplerV1([point])(0), 1280, 720)).toThrow('kind');
	});

	it('frames a box so that every corner is on screen, in both projections', () => {
		const box = new Box3(new Vector3(-6, 0, -2), new Vector3(2, 3, 10));
		for (const view of SUGGESTED_VIEWS_V1) {
			for (const projection of ['perspective', 'orthographic'] as const) {
				const point = frameBoundingBoxV1(box, view, { projection });
				const camera = projection === 'perspective' ? new PerspectiveCamera() : new OrthographicCamera();
				applyEvaluatedCameraV1(camera, cameraPathSamplerV1([point])(0), 1280, 720);
				camera.updateMatrixWorld();
				for (let corner = 0; corner < 8; corner++) {
					const v = new Vector3(
						corner & 1 ? box.max.x : box.min.x, corner & 2 ? box.max.y : box.min.y, corner & 4 ? box.max.z : box.min.z
					).project(camera);
					expect(Math.max(Math.abs(v.x), Math.abs(v.y), Math.abs(v.z))).toBeLessThanOrEqual(1);
				}
			}
		}
		expect(frameBoundingBoxV1(box, 'front').position[2]).toBeGreaterThan(10);
		expect(frameBoundingBoxV1(box, 'left').position[0]).toBeLessThan(-6);
		expect(() => frameBoundingBoxV1(new Box3(), 'front')).toThrow('bounding box');
	});
});
