import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
	backProjectCameraPixelV1,
	createCameraDepthPointCloudV1,
	createCameraIntrinsicsProjectionMatrixV1,
	createOpenCvCameraDepthPointCloudV1,
	opencvWorldToCameraToThreeCameraWorldV1,
	projectCameraPointToPixelV1,
	type SceneCameraDepthProjectionInputV1,
	type SceneDepthMapV1
} from './scene-spatial-visuals-three-v1.js';

const HASH = `sha256:${'a'.repeat(64)}`;

function frame(overrides: Partial<SceneCameraDepthProjectionInputV1> = {}): SceneCameraDepthProjectionInputV1 {
	return {
		rgb: new Uint8Array(2 * 2 * 3).fill(128),
		channels: 3,
		intrinsics: { imageWidth: 2, imageHeight: 2, fx: 2, fy: 2, cx: 1, cy: 1, calibrated: false },
		cameraToWorld: { position: [0, 0, 0], quaternion: [0, 0, 0, 1], calibrated: false },
		depth: { kind: 'metric_meters', values: new Float32Array([1, 2, 3, 4]), modelRevision: 'metric-fixture-v1' },
		provenance: 'fixture',
		...overrides
	};
}

describe('scene-spatial-visuals-three-v1 calibrated projection', () => {
	it('round-trips a known camera point through asymmetric intrinsics', () => {
		const intrinsics = { imageWidth: 100, imageHeight: 80, fx: 73, fy: 69, cx: 41, cy: 33, calibrated: false };
		const cameraPoint = backProjectCameraPixelV1(12.5, 24.5, 3.25, intrinsics);
		expect(projectCameraPointToPixelV1(cameraPoint, intrinsics)).toEqual([12.5, 24.5]);
	});

	it('accounts for principal point and WebGL/WebGPU depth ranges in projection matrices', () => {
		const intrinsics = { imageWidth: 100, imageHeight: 80, fx: 73, fy: 69, cx: 41, cy: 33, calibrated: false };
		const point = new THREE.Vector4(...backProjectCameraPixelV1(0.5, 0.5, 2, intrinsics), 1);
		for (const clipSpace of ['webgl', 'webgpu'] as const) {
			const clip = point.clone().applyMatrix4(createCameraIntrinsicsProjectionMatrixV1(intrinsics, 0.1, 100, clipSpace));
			expect(clip.x / clip.w).toBeCloseTo(2 * 0.5 / intrinsics.imageWidth - 1, 6);
			expect(clip.y / clip.w).toBeCloseTo(1 - 2 * 0.5 / intrinsics.imageHeight, 6);
		}
		const nearPoint = new THREE.Vector4(0, 0, -0.1, 1);
		const webglNear = nearPoint.clone().applyMatrix4(createCameraIntrinsicsProjectionMatrixV1(intrinsics, 0.1, 100, 'webgl'));
		const webgpuNear = nearPoint.clone().applyMatrix4(createCameraIntrinsicsProjectionMatrixV1(intrinsics, 0.1, 100, 'webgpu'));
		expect(webglNear.z / webglNear.w).toBeCloseTo(-1, 6);
		expect(webgpuNear.z / webgpuNear.w).toBeCloseTo(0, 6);
		expect(() => createCameraIntrinsicsProjectionMatrixV1(intrinsics, 0.1, 100, 'vulkan' as 'webgl'))
			.toThrow('SCENE_CAMERA_CLIP_SPACE_INVALID');
	});

	it('converts OpenCV world-to-camera into a rigid Three.js camera-to-world pose once', () => {
		const conversion = opencvWorldToCameraToThreeCameraWorldV1({
			worldToCamera: new THREE.Matrix4().makeTranslation(-2, -3, -4),
			calibrationRevision: 'cal-fixture-v1'
		});
		const worldOrigin = new THREE.Vector3(0, 0, 0).applyMatrix4(conversion.matrix);
		expect(worldOrigin.toArray()).toEqual([2, 3, 4]);
		expect(conversion.sourceConvention).toBe('OPENCV_WORLD_TO_CAMERA');
		expect(conversion.destinationConvention).toBe('THREE_CAMERA_TO_WORLD');
		expect(() => opencvWorldToCameraToThreeCameraWorldV1({
			worldToCamera: new THREE.Matrix4().makeScale(2, 1, 1),
			calibrationRevision: 'bad-scale'
		})).toThrow('SCENE_RIGID_TRANSFORM_NOT_ROTATION');
	});

	it('emits source-pixel indices, confidence filtering, digest lineage, bounds and linearized colors', () => {
		const result = createCameraDepthPointCloudV1(frame({
			confidence: new Float32Array([0.1, 0.9, 0.2, 0.8]),
			minimumConfidence: 0.5,
			sampleStep: 1,
			sourceRevision: HASH,
			sourceSha256: HASH,
			depthSourceSha256: HASH
		}));
		expect(result.projection.pointCount).toBe(2);
		expect(Array.from(result.points.geometry.getAttribute('sourcePixel').array)).toEqual([1, 3]);
		expect(result.points.geometry.getAttribute('position').count).toBe(2);
		expect(result.points.geometry.boundingBox).not.toBeNull();
		expect(result.points.geometry.getAttribute('color').getX(0)).toBeCloseTo(0.216, 2);
		expect(result.points.userData.sourceRevision).toBe(HASH);
		expect(result.points.userData.sourceRef).toBeNull();
		expect(result.points.userData.visualizationOnly).toBe(true);
	});

	it('raises stride to honor the point budget and rejects inconsistent source digests', () => {
		const depth = new Float32Array(16).fill(1);
		const rgb = new Uint8Array(16 * 3);
		const bounded = createCameraDepthPointCloudV1(frame({
			rgb,
			intrinsics: { imageWidth: 4, imageHeight: 4, fx: 4, fy: 4, cx: 2, cy: 2, calibrated: false },
			depth: { kind: 'metric_meters', values: depth, modelRevision: null },
			sampleStep: 1,
			maxPoints: 4
		}));
		expect(bounded.projection.sampleStep).toBe(2);
		expect(bounded.projection.pointCount).toBe(4);
		expect(() => createCameraDepthPointCloudV1(frame({ sourceRevision: HASH, sourceSha256: `sha256:${'b'.repeat(64)}` })))
			.toThrow('SCENE_DEPTH_SOURCE_REVISION_DIGEST_MISMATCH');
		expect(() => createCameraDepthPointCloudV1(frame({ channels: 2 as 3 })))
			.toThrow('SCENE_DEPTH_CHANNEL_COUNT_INVALID');
	});

	it('keeps relative and illustrative depth distinct and routes OpenCV metric frames through the shared owner', () => {
		const relative: SceneDepthMapV1 = {
			kind: 'relative_01', values: new Float32Array([0.5, 0.5, 0.5, 0.5]),
			nearPlaneDepth: 1, farPlaneDepth: 3, nearValue: 'high', modelRevision: null
		};
		const relativeResult = createCameraDepthPointCloudV1(frame({ depth: relative }));
		expect(relativeResult.projection.coordinateStatus).toBe('relative_monocular');
		const illustrative = createCameraDepthPointCloudV1(frame({ depth: { ...relative, kind: 'illustrative_01', modelRevision: null } }));
		expect(illustrative.projection.coordinateStatus).toBe('illustrative_uncalibrated');
		const metricFrame = frame();
		const openCv = createOpenCvCameraDepthPointCloudV1({
			rgb: metricFrame.rgb,
			channels: metricFrame.channels,
			intrinsics: metricFrame.intrinsics,
			depth: metricFrame.depth,
			provenance: 'fixture',
			opencvExtrinsic: { worldToCamera: new THREE.Matrix4(), calibrationRevision: 'cal-fixture-v1' }
		});
		expect(openCv.points.userData.cameraExtrinsicCalibrationRevision).toBe('cal-fixture-v1');
		expect(openCv.points.userData.coordinateStatus).toBe('illustrative_uncalibrated');
	});
});
