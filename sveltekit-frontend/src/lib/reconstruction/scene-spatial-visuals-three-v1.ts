import * as THREE from 'three';

export const SCENE_SPATIAL_VISUALS_THREE_REVISION_V1 = 'scene-spatial-visuals-three-v1' as const;
export const SCENE_SPLINE_MAX_CONTROL_POINTS_V1 = 64;
export const SCENE_SPLINE_MAX_SAMPLES_V1 = 512;
export const SCENE_POINT_CLOUD_MAX_POINTS_V1 = 250_000;
export const SCENE_DEPTH_PROJECTION_MAX_PIXELS_V1 = 16_000_000;

export type SceneCoordinateStatusV1 =
	| 'illustrative_uncalibrated'
	| 'relative_monocular'
	| 'calibrated_world';

export type SceneSpatialProvenanceV1 = 'hypothesis' | 'fixture';
export type ScenePointCloudDataV1 = {
	/** XYZ triplets in the declared scene coordinate frame. Input is copied into owned geometry. */
	positions: Float32Array;
	/** Optional packed RGB bytes, three values per point. */
	colors?: Uint8Array;
	coordinateStatus: SceneCoordinateStatusV1;
	provenance: SceneSpatialProvenanceV1;
	pointSize?: number;
	name?: string;
};

export interface CameraIntrinsicsV1 {
	imageWidth: number;
	imageHeight: number;
	fx: number;
	fy: number;
	cx: number;
	cy: number;
	calibrated: boolean;
	calibrationRevision?: string;
}

export interface CameraToWorldPoseV1 {
	position: readonly [number, number, number];
	quaternion: readonly [number, number, number, number];
	calibrated: boolean;
}

export interface OpenCvWorldToCameraExtrinsicV1 {
	worldToCamera: THREE.Matrix4;
	calibrationRevision: string;
}

export interface ThreeCameraToWorldTransformV1 {
	matrix: THREE.Matrix4;
	sourceConvention: 'OPENCV_WORLD_TO_CAMERA';
	destinationConvention: 'THREE_CAMERA_TO_WORLD';
	calibrationRevision: string;
}

export type SceneDepthMapV1 =
	| { kind: 'metric_meters'; values: Float32Array; modelRevision: string | null }
	| { kind: 'illustrative_01'; values: Float32Array; nearPlaneDepth: number; farPlaneDepth: number; nearValue: 'low' | 'high'; modelRevision: null }
	| {
			kind: 'relative_01';
			values: Float32Array;
			nearPlaneDepth: number;
			farPlaneDepth: number;
			nearValue: 'low' | 'high';
			modelRevision: string | null;
		};

export interface SceneDepthProjectionResultV1 {
	points: THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial>;
	projection: {
		schema: 'atlas.scene-depth-projection.v1';
		width: number;
		height: number;
		sampleStep: number;
		pointCount: number;
		depthKind: SceneDepthMapV1['kind'];
		modelRevision: string | null;
		coordinateStatus: SceneCoordinateStatusV1;
		cameraCalibrationRevision: string | null;
	};
}

export interface SceneCameraDepthProjectionInputV1 {
	rgb: Uint8Array;
	channels: 3 | 4;
	intrinsics: CameraIntrinsicsV1;
	cameraToWorld: CameraToWorldPoseV1;
	depth: SceneDepthMapV1;
	provenance: SceneSpatialProvenanceV1;
	sourceRevision?: string | null;
	sourceSha256?: string | null;
	depthSourceSha256?: string | null;
	confidence?: Float32Array;
	minimumConfidence?: number;
	sampleStep?: number;
	maxPoints?: number;
	pointSize?: number;
	name?: string;
}

export interface SceneOpenCvDepthProjectionInputV1 extends Omit<SceneCameraDepthProjectionInputV1, 'cameraToWorld'> {
	opencvExtrinsic: OpenCvWorldToCameraExtrinsicV1;
}

export type SceneSplineOptionsV1 = {
	coordinateStatus: SceneCoordinateStatusV1;
	provenance: SceneSpatialProvenanceV1;
	samples?: number;
	color?: THREE.ColorRepresentation;
	dashed?: boolean;
	dashSize?: number;
	gapSize?: number;
	name?: string;
};

function assertCoordinateStatus(value: string): asserts value is SceneCoordinateStatusV1 {
	if (!['illustrative_uncalibrated', 'relative_monocular', 'calibrated_world'].includes(value)) {
		throw new TypeError('SCENE_COORDINATE_STATUS_INVALID');
	}
}

function assertProvenance(value: string): asserts value is SceneSpatialProvenanceV1 {
	if (!['hypothesis', 'fixture'].includes(value)) {
		throw new TypeError('SCENE_SPATIAL_PROVENANCE_INVALID');
	}
}

function validateCameraIntrinsicsV1(intrinsics: CameraIntrinsicsV1): void {
	const { imageWidth, imageHeight, fx, fy, cx, cy } = intrinsics;
	if (!Number.isSafeInteger(imageWidth) || !Number.isSafeInteger(imageHeight) || imageWidth < 1 || imageHeight < 1 ||
		imageWidth * imageHeight > SCENE_DEPTH_PROJECTION_MAX_PIXELS_V1 || typeof intrinsics.calibrated !== 'boolean' ||
		![fx, fy, cx, cy].every(Number.isFinite) || fx <= 0 || fy <= 0 || cx < 0 || cx >= imageWidth || cy < 0 || cy >= imageHeight) {
		throw new RangeError('SCENE_CAMERA_INTRINSICS_INVALID');
	}
	if (intrinsics.calibrated && !intrinsics.calibrationRevision?.trim()) {
		throw new Error('SCENE_CAMERA_CALIBRATION_REVISION_REQUIRED');
	}
}

function validateCameraPoseV1(pose: CameraToWorldPoseV1): THREE.Quaternion {
	if (!pose.position.every(Number.isFinite) || !pose.quaternion.every(Number.isFinite)) {
		throw new TypeError('SCENE_CAMERA_POSE_NON_FINITE');
	}
	if (typeof pose.calibrated !== 'boolean') throw new TypeError('SCENE_CAMERA_POSE_CALIBRATION_STATE_INVALID');
	const quaternion = new THREE.Quaternion(...pose.quaternion);
	if (quaternion.lengthSq() < 1e-12) throw new RangeError('SCENE_CAMERA_QUATERNION_ZERO');
	return quaternion.normalize();
}

function backProjectUncheckedV1(u: number, v: number, depth: number, intrinsics: CameraIntrinsicsV1): [number, number, number] {
	return [((u - intrinsics.cx) * depth) / intrinsics.fx, ((intrinsics.cy - v) * depth) / intrinsics.fy, -depth];
}

function validateRigidMatrixV1(matrix: THREE.Matrix4): void {
	const e = matrix.elements;
	if (!e.every(Number.isFinite) || Math.abs(e[3]!) > 1e-8 || Math.abs(e[7]!) > 1e-8 ||
		Math.abs(e[11]!) > 1e-8 || Math.abs(e[15]! - 1) > 1e-8) {
		throw new TypeError('SCENE_RIGID_TRANSFORM_INVALID');
	}
	const x = new THREE.Vector3(e[0]!, e[1]!, e[2]!);
	const y = new THREE.Vector3(e[4]!, e[5]!, e[6]!);
	const z = new THREE.Vector3(e[8]!, e[9]!, e[10]!);
	const determinant = x.dot(new THREE.Vector3().crossVectors(y, z));
	if (Math.abs(x.length() - 1) > 1e-5 || Math.abs(y.length() - 1) > 1e-5 || Math.abs(z.length() - 1) > 1e-5 ||
		Math.abs(x.dot(y)) > 1e-5 || Math.abs(x.dot(z)) > 1e-5 || Math.abs(y.dot(z)) > 1e-5 || Math.abs(determinant - 1) > 1e-5) {
		throw new TypeError('SCENE_RIGID_TRANSFORM_NOT_ROTATION');
	}
}

/** Convert OpenCV world-to-camera extrinsics once into Three.js camera-to-world convention. */
export function opencvWorldToCameraToThreeCameraWorldV1(
	extrinsic: OpenCvWorldToCameraExtrinsicV1
): ThreeCameraToWorldTransformV1 {
	if (!extrinsic.calibrationRevision.trim()) throw new Error('SCENE_CALIBRATION_REVISION_REQUIRED');
	validateRigidMatrixV1(extrinsic.worldToCamera);
	const opencvCameraToWorld = extrinsic.worldToCamera.clone().invert();
	const opencvToThreeCamera = new THREE.Matrix4().makeRotationX(Math.PI);
	const matrix = opencvCameraToWorld.multiply(opencvToThreeCamera);
	validateRigidMatrixV1(matrix);
	return {
		matrix,
		sourceConvention: 'OPENCV_WORLD_TO_CAMERA',
		destinationConvention: 'THREE_CAMERA_TO_WORLD',
		calibrationRevision: extrinsic.calibrationRevision
	};
}

/** Build an asymmetric OpenGL projection matrix from pinhole intrinsics, including principal-point offsets. */
export function createCameraIntrinsicsProjectionMatrixV1(
	intrinsics: CameraIntrinsicsV1,
	near: number,
	far: number,
	clipSpace: 'webgl' | 'webgpu' = 'webgl'
): THREE.Matrix4 {
	validateCameraIntrinsicsV1(intrinsics);
	if (clipSpace !== 'webgl' && clipSpace !== 'webgpu') throw new TypeError('SCENE_CAMERA_CLIP_SPACE_INVALID');
	if (!Number.isFinite(near) || !Number.isFinite(far) || near <= 0 || far <= near) {
		throw new RangeError('SCENE_CAMERA_CLIP_RANGE_INVALID');
	}
	const { imageWidth: width, imageHeight: height, fx, fy, cx, cy } = intrinsics;
	const depthScale = clipSpace === 'webgpu' ? -far / (far - near) : -(far + near) / (far - near);
	const depthOffset = clipSpace === 'webgpu' ? -far * near / (far - near) : -2 * far * near / (far - near);
	return new THREE.Matrix4().set(
		2 * fx / width, 0, 1 - 2 * cx / width, 0,
		0, 2 * fy / height, 2 * cy / height - 1, 0,
		0, 0, depthScale, depthOffset,
		0, 0, -1, 0
	);
}

function srgbByteToLinearV1(byte: number): number {
	const value = byte / 255;
	return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

/** Back-project one pixel using pinhole intrinsics into Three.js camera space (+X right, +Y up, forward -Z). */
export function backProjectCameraPixelV1(
	u: number,
	v: number,
	depth: number,
	intrinsics: CameraIntrinsicsV1
): [number, number, number] {
	validateCameraIntrinsicsV1(intrinsics);
	if (![u, v, depth].every(Number.isFinite) || u < 0 || v < 0 || u >= intrinsics.imageWidth || v >= intrinsics.imageHeight || depth <= 0) {
		throw new RangeError('SCENE_CAMERA_PIXEL_OR_DEPTH_INVALID');
	}
	return backProjectUncheckedV1(u, v, depth, intrinsics);
}

/** Project a point in Three.js camera space back to source-image pixel coordinates. */
export function projectCameraPointToPixelV1(
	point: readonly [number, number, number],
	intrinsics: CameraIntrinsicsV1
): [number, number] | null {
	validateCameraIntrinsicsV1(intrinsics);
	if (!point.every(Number.isFinite)) throw new TypeError('SCENE_CAMERA_POINT_NON_FINITE');
	const depth = -point[2];
	if (depth <= 0) return null;
	return [intrinsics.fx * point[0] / depth + intrinsics.cx, intrinsics.cy - intrinsics.fy * point[1] / depth];
}

/**
 * Convert a loaded source RGB(A) buffer plus a revisioned depth map to an illustrative point cloud.
 * `relative_01` maps to caller-selected near/far preview planes only; it never becomes metric geometry.
 */
export function createCameraDepthPointCloudV1(input: SceneCameraDepthProjectionInputV1): SceneDepthProjectionResultV1 {
	validateCameraIntrinsicsV1(input.intrinsics);
	const rotation = validateCameraPoseV1(input.cameraToWorld);
	const { imageWidth: width, imageHeight: height } = input.intrinsics;
	if (input.channels !== 3 && input.channels !== 4) throw new RangeError('SCENE_DEPTH_CHANNEL_COUNT_INVALID');
	if (width * height !== input.depth.values.length || input.rgb.length !== width * height * input.channels) {
		throw new RangeError('SCENE_DEPTH_IMAGE_DIMENSIONS_MISMATCH');
	}
	if (input.confidence && input.confidence.length !== width * height) throw new RangeError('SCENE_DEPTH_CONFIDENCE_DIMENSIONS_MISMATCH');
	const minimumConfidence = input.minimumConfidence ?? 0;
	if (!Number.isFinite(minimumConfidence) || minimumConfidence < 0 || minimumConfidence > 1) {
		throw new RangeError('SCENE_DEPTH_CONFIDENCE_THRESHOLD_INVALID');
	}
	for (const [label, value] of [['sourceRevision', input.sourceRevision], ['sourceSha256', input.sourceSha256], ['depthSourceSha256', input.depthSourceSha256]] as const) {
		if (value !== undefined && value !== null && !/^(?:sha256:)?[a-f0-9]{64}$/.test(value)) {
			throw new TypeError(`SCENE_DEPTH_${label.toUpperCase()}_INVALID`);
		}
	}
	if (input.sourceRevision && input.sourceSha256 && input.sourceRevision.replace(/^sha256:/, '') !== input.sourceSha256.replace(/^sha256:/, '')) {
		throw new Error('SCENE_DEPTH_SOURCE_REVISION_DIGEST_MISMATCH');
	}
	if (input.depth.modelRevision !== null && !input.depth.modelRevision.trim()) throw new Error('SCENE_DEPTH_MODEL_REVISION_INVALID');
	if (input.depth.kind === 'relative_01' &&
		(!Number.isFinite(input.depth.nearPlaneDepth) || !Number.isFinite(input.depth.farPlaneDepth) ||
			input.depth.nearPlaneDepth <= 0 || input.depth.farPlaneDepth <= input.depth.nearPlaneDepth)) {
		throw new RangeError('SCENE_RELATIVE_DEPTH_RANGE_INVALID');
	}
	const step = input.sampleStep ?? 4;
	if (!Number.isSafeInteger(step) || step < 1 || step > 64) throw new RangeError('SCENE_DEPTH_SAMPLE_STEP_INVALID');
	const maxPoints = input.maxPoints ?? SCENE_POINT_CLOUD_MAX_POINTS_V1;
	if (!Number.isSafeInteger(maxPoints) || maxPoints < 1 || maxPoints > SCENE_POINT_CLOUD_MAX_POINTS_V1) {
		throw new RangeError('SCENE_DEPTH_POINT_BUDGET_INVALID');
	}
	const samplesAt = (candidateStep: number) => Math.ceil(width / candidateStep) * Math.ceil(height / candidateStep);
	let lowStep = step;
	let highStep = step;
	const maxDimension = Math.max(width, height);
	while (samplesAt(highStep) > maxPoints && highStep < maxDimension) highStep = Math.min(maxDimension, highStep * 2);
	if (samplesAt(highStep) > maxPoints) throw new RangeError('SCENE_DEPTH_POINT_BUDGET_EXCEEDED');
	while (lowStep < highStep) {
		const middle = Math.floor((lowStep + highStep) / 2);
		if (samplesAt(middle) <= maxPoints) highStep = middle;
		else lowStep = middle + 1;
	}
	const sampleStep = lowStep;

	const positions: number[] = [];
	const colors: number[] = [];
	const sourcePixels: number[] = [];
	const worldPosition = new THREE.Vector3();
	const cameraPosition = new THREE.Vector3();
	const cameraOrigin = new THREE.Vector3(...input.cameraToWorld.position);
	for (let y = 0; y < height; y += sampleStep) {
		for (let x = 0; x < width; x += sampleStep) {
			const sourceIndex = y * width + x;
			if (input.confidence && (!Number.isFinite(input.confidence[sourceIndex]!) || input.confidence[sourceIndex]! < minimumConfidence)) continue;
			const depthValue = input.depth.values[sourceIndex]!;
			if (!Number.isFinite(depthValue)) continue;
			let cameraDepth: number;
			if (input.depth.kind === 'metric_meters') {
				if (depthValue <= 0) continue;
				cameraDepth = depthValue;
			} else {
				if (depthValue < 0 || depthValue > 1) continue;
				const nearAlpha = input.depth.nearValue === 'low' ? depthValue : 1 - depthValue;
				cameraDepth = input.depth.nearPlaneDepth + nearAlpha * (input.depth.farPlaneDepth - input.depth.nearPlaneDepth);
			}
			const [cameraX, cameraY, cameraZ] = backProjectUncheckedV1(x + 0.5, y + 0.5, cameraDepth, input.intrinsics);
			cameraPosition.set(cameraX, cameraY, cameraZ).applyQuaternion(rotation);
			worldPosition.copy(cameraPosition).add(cameraOrigin);
			positions.push(worldPosition.x, worldPosition.y, worldPosition.z);
			const colorOffset = sourceIndex * input.channels;
			colors.push(input.rgb[colorOffset]!, input.rgb[colorOffset + 1]!, input.rgb[colorOffset + 2]!);
			sourcePixels.push(sourceIndex);
		}
	}
	if (positions.length === 0) throw new Error('SCENE_DEPTH_MAP_HAS_NO_VALID_SAMPLES');
	const coordinateStatus: SceneCoordinateStatusV1 = input.depth.kind === 'relative_01'
		? 'relative_monocular'
		: input.depth.kind === 'metric_meters' && input.intrinsics.calibrated && input.cameraToWorld.calibrated
			? 'calibrated_world'
			: 'illustrative_uncalibrated';
	const points = createScenePointCloudThreeV1({
		positions: new Float32Array(positions),
		colors: new Uint8Array(colors),
		coordinateStatus,
		provenance: input.provenance,
		pointSize: input.pointSize,
		name: input.name ?? 'camera-depth-point-cloud-v1'
	});
	points.userData = {
		...points.userData,
		depthKind: input.depth.kind,
		depthModelRevision: input.depth.modelRevision,
		depthModelRevisionKnown: input.depth.modelRevision !== null,
		cameraCalibrated: input.intrinsics.calibrated && input.cameraToWorld.calibrated,
		sampleStep,
		sourceRef: null,
		sourceRevision: input.sourceRevision ?? null,
		sourceSha256: input.sourceSha256 ?? null,
		sourceDigestProvided: input.sourceSha256 !== undefined && input.sourceSha256 !== null,
		depthSourceSha256: input.depthSourceSha256 ?? null,
		cameraCoordinateConvention: 'THREE_CAMERA_X_RIGHT_Y_UP_NEGATIVE_Z_FORWARD',
		outputCoordinateConvention: 'THREE_WORLD',
		colorEncoding: 'SRGB_BYTES_TO_LINEAR_FLOAT32'
	};
	points.geometry.setAttribute('sourcePixel', new THREE.Uint32BufferAttribute(sourcePixels, 1));
	points.userData.cpuAttributeBytes += points.geometry.getAttribute('sourcePixel').array.byteLength;
	return {
		points,
		projection: {
			schema: 'atlas.scene-depth-projection.v1',
			width,
			height,
			sampleStep,
			pointCount: positions.length / 3,
			depthKind: input.depth.kind,
			modelRevision: input.depth.modelRevision,
			coordinateStatus,
			cameraCalibrationRevision: input.intrinsics.calibrationRevision ?? null
		}
	};
}

/** Apply the OpenCV extrinsic conversion once, then reuse the common bounded point-cloud builder. */
export function createOpenCvCameraDepthPointCloudV1(input: SceneOpenCvDepthProjectionInputV1): SceneDepthProjectionResultV1 {
	const converted = opencvWorldToCameraToThreeCameraWorldV1(input.opencvExtrinsic);
	if (input.intrinsics.calibrationRevision && input.intrinsics.calibrationRevision !== converted.calibrationRevision) {
		throw new Error('SCENE_CAMERA_CALIBRATION_REVISION_MISMATCH');
	}
	const position = new THREE.Vector3();
	const quaternion = new THREE.Quaternion();
	const scale = new THREE.Vector3();
	converted.matrix.decompose(position, quaternion, scale);
	if (Math.abs(scale.x - 1) > 1e-5 || Math.abs(scale.y - 1) > 1e-5 || Math.abs(scale.z - 1) > 1e-5) {
		throw new Error('SCENE_CAMERA_TRANSFORM_SCALE_NOT_SUPPORTED');
	}
	const result = createCameraDepthPointCloudV1({
		...input,
		cameraToWorld: {
			position: [position.x, position.y, position.z],
			quaternion: [quaternion.x, quaternion.y, quaternion.z, quaternion.w],
			calibrated: false
		}
	});
	result.points.userData = {
		...result.points.userData,
		cameraExtrinsicSourceConvention: converted.sourceConvention,
		cameraExtrinsicDestinationConvention: converted.destinationConvention,
		cameraExtrinsicCalibrationRevision: converted.calibrationRevision
	};
	result.projection.cameraCalibrationRevision = converted.calibrationRevision;
	return result;
}

/**
 * Build a bounded Catmull-Rom visualization from caller-supplied control points.
 * The helper preserves the control points in userData for deterministic replay;
 * it does not infer camera moves or make a path an evidentiary fact.
 */
export function createSceneSplineLineV1(
	controlPoints: readonly (readonly [number, number, number])[],
	options: SceneSplineOptionsV1
): THREE.Line<THREE.BufferGeometry, THREE.LineBasicMaterial | THREE.LineDashedMaterial> {
	assertCoordinateStatus(options.coordinateStatus);
	assertProvenance(options.provenance);
	if (controlPoints.length < 2 || controlPoints.length > SCENE_SPLINE_MAX_CONTROL_POINTS_V1) {
		throw new RangeError('SCENE_SPLINE_CONTROL_POINT_COUNT_INVALID');
	}
	const samples = options.samples ?? 96;
	if (!Number.isSafeInteger(samples) || samples < 2 || samples > SCENE_SPLINE_MAX_SAMPLES_V1) {
		throw new RangeError('SCENE_SPLINE_SAMPLE_COUNT_INVALID');
	}
	for (const point of controlPoints) {
		if (point.length !== 3 || !point.every(Number.isFinite)) throw new TypeError('SCENE_SPLINE_POINT_INVALID');
	}

	const curve = new THREE.CatmullRomCurve3(controlPoints.map(([x, y, z]) => new THREE.Vector3(x, y, z)));
	const geometry = new THREE.BufferGeometry().setFromPoints(curve.getPoints(samples));
	const material = options.dashed
		? new THREE.LineDashedMaterial({
				color: options.color ?? 0x22d3ee,
				dashSize: options.dashSize ?? 0.12,
				gapSize: options.gapSize ?? 0.06
			})
		: new THREE.LineBasicMaterial({ color: options.color ?? 0x22d3ee });
	const line = new THREE.Line(geometry, material);
	if (options.dashed) line.computeLineDistances();
	line.name = options.name ?? 'scene-spline-v1';
	line.userData = {
		helperRevision: SCENE_SPATIAL_VISUALS_THREE_REVISION_V1,
		controlPoints: controlPoints.map((point) => [...point]),
		sampleCount: samples,
		coordinateStatus: options.coordinateStatus,
		provenance: options.provenance,
		visualizationOnly: true
	};
	return line;
}

/** Build an owned, bounded Three.js point cloud for diagnostics or scene preview. */
export function createScenePointCloudThreeV1(input: ScenePointCloudDataV1): THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial> {
	assertCoordinateStatus(input.coordinateStatus);
	assertProvenance(input.provenance);
	if (input.positions.length === 0 || input.positions.length % 3 !== 0) {
		throw new RangeError('SCENE_POINT_CLOUD_POSITION_LENGTH_INVALID');
	}
	const pointCount = input.positions.length / 3;
	if (pointCount > SCENE_POINT_CLOUD_MAX_POINTS_V1) throw new RangeError('SCENE_POINT_CLOUD_POINT_LIMIT_EXCEEDED');
	if (!input.positions.every((value) => Number.isFinite(value) && Number.isFinite(Math.fround(value)))) {
		throw new TypeError('SCENE_POINT_CLOUD_NON_FINITE_FLOAT32_POSITION');
	}
	if (input.colors && input.colors.length !== pointCount * 3) throw new RangeError('SCENE_POINT_CLOUD_COLOR_LENGTH_INVALID');
	const pointSize = input.pointSize ?? 0.035;
	if (!Number.isFinite(pointSize) || pointSize <= 0 || pointSize > 1) throw new RangeError('SCENE_POINT_CLOUD_POINT_SIZE_INVALID');

	const geometry = new THREE.BufferGeometry();
	geometry.setAttribute('position', new THREE.Float32BufferAttribute(input.positions.slice(), 3));
	if (input.colors) {
		const normalizedColors = new Float32Array(input.colors.length);
		for (let i = 0; i < input.colors.length; i++) normalizedColors[i] = srgbByteToLinearV1(input.colors[i]!);
		geometry.setAttribute('color', new THREE.Float32BufferAttribute(normalizedColors, 3));
	}
	geometry.computeBoundingBox();
	geometry.computeBoundingSphere();
	const material = new THREE.PointsMaterial({
		color: input.colors ? 0xffffff : 0x6ee7f9,
		size: pointSize,
		sizeAttenuation: true,
		vertexColors: input.colors !== undefined
	});
	const points = new THREE.Points(geometry, material);
	points.name = input.name ?? 'scene-point-cloud-v1';
	points.userData = {
		helperRevision: SCENE_SPATIAL_VISUALS_THREE_REVISION_V1,
		pointCount,
		coordinateStatus: input.coordinateStatus,
		provenance: input.provenance,
		visualizationOnly: true,
		cpuAttributeBytes: geometry.getAttribute('position').array.byteLength + (geometry.getAttribute('color')?.array.byteLength ?? 0)
	};
	return points;
}
