/**
 * Multi-view geometry checks: reprojection error, triangulation and distance with uncertainty.
 * Same camera convention as multi-view-scene-three-v1: camera-to-world rows, OpenGL axes
 * (looking down -Z), pixel origin top-left. Pure module.
 *
 * A low reprojection error means the rays agree in the images. It does not prove metric scale.
 */
import { assertSameSceneFrameV1, scenePositionV1Schema, type ScenePositionV1 } from '../splat/scene-coordinate-frame-v1';

export type Point3V1 = readonly [number, number, number];
export type PixelV1 = readonly [number, number];

export interface PosedPinholeV1 {
	fl_x: number;
	fl_y: number;
	cx: number;
	cy: number;
	/** Camera-to-world, 4 rows of 4. */
	transform_matrix: readonly (readonly number[])[];
}

export interface PixelObservationV1 {
	camera: PosedPinholeV1;
	pixel: PixelV1;
}

/** Rays closer to parallel than this give an unstable depth, so triangulation refuses them. */
export const MIN_TRIANGULATION_ANGLE_DEG_V1 = 1;
/** Two views from one place give no depth, whatever their angle. */
export const MIN_TRIANGULATION_BASELINE_M_V1 = 0.01;

const dot = (a: Point3V1, b: Point3V1) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Rotation columns (camera axes in world space) and camera centre; rejects non-rigid matrices. */
function pose(camera: PosedPinholeV1) {
	const m = camera.transform_matrix;
	const column = (j: number): Point3V1 => [m[0]?.[j] ?? NaN, m[1]?.[j] ?? NaN, m[2]?.[j] ?? NaN];
	const [x, y, z, centre] = [column(0), column(1), column(2), column(3)];
	const rigid =
		[x, y, z].every((a, i) => [x, y, z].every((b, j) => Math.abs(dot(a, b) - (i === j ? 1 : 0)) < 1e-6)) &&
		// determinant +1: a reflected camera would mirror the scene
		(x[1] * y[2] - x[2] * y[1]) * z[0] + (x[2] * y[0] - x[0] * y[2]) * z[1] + (x[0] * y[1] - x[1] * y[0]) * z[2] > 0;
	if (!rigid || !centre.every(Number.isFinite)) throw new Error('GEOMETRY_POSE_NOT_RIGID');
	if (![camera.fl_x, camera.fl_y, camera.cx, camera.cy].every(Number.isFinite)) throw new Error('GEOMETRY_INTRINSICS_INVALID');
	if (!(camera.fl_x > 0 && camera.fl_y > 0)) throw new Error('GEOMETRY_INTRINSICS_INVALID');
	return { x, y, z, centre };
}

export function projectPointV1(point: Point3V1, camera: PosedPinholeV1): PixelV1 {
	if (!point.every(Number.isFinite)) throw new Error('GEOMETRY_INPUT_NOT_FINITE');
	const { x, y, z, centre } = pose(camera);
	const d: Point3V1 = [point[0] - centre[0], point[1] - centre[1], point[2] - centre[2]];
	const depth = dot(d, z);
	if (!(depth < 0)) throw new Error('GEOMETRY_POINT_BEHIND_CAMERA');
	return [camera.cx - (camera.fl_x * dot(d, x)) / depth, camera.cy + (camera.fl_y * dot(d, y)) / depth];
}

export function reprojectionErrorV1(point: Point3V1, observations: readonly PixelObservationV1[]) {
	if (observations.length === 0) throw new Error('GEOMETRY_NO_OBSERVATIONS');
	const perViewPx = observations.map(({ camera, pixel }) => {
		if (!pixel.every(Number.isFinite)) throw new Error('GEOMETRY_INPUT_NOT_FINITE');
		const [u, v] = projectPointV1(point, camera);
		return Math.hypot(u - pixel[0], v - pixel[1]);
	});
	return {
		perViewPx,
		rmsPx: Math.sqrt(perViewPx.reduce((sum, e) => sum + e * e, 0) / perViewPx.length),
		maxPx: Math.max(...perViewPx),
	};
}

/** Least-squares point closest to every viewing ray. */
export function triangulatePointV1(observations: readonly PixelObservationV1[]) {
	if (observations.length < 2) throw new Error('GEOMETRY_NEEDS_TWO_VIEWS');
	const rays = observations.map(({ camera, pixel }) => {
		if (!pixel.every(Number.isFinite)) throw new Error('GEOMETRY_INPUT_NOT_FINITE');
		const { x, y, z, centre } = pose(camera);
		const a = (pixel[0] - camera.cx) / camera.fl_x;
		const b = -(pixel[1] - camera.cy) / camera.fl_y;
		const length = Math.hypot(a, b, 1);
		const direction = [0, 1, 2].map((i) => (a * x[i]! + b * y[i]! - z[i]!) / length) as unknown as Point3V1;
		return { centre, direction };
	});

	const separated = rays.flatMap((p, i) => rays.slice(i + 1)
		.filter((q) => Math.hypot(...p.centre.map((c, k) => c - q.centre[k]!)) >= MIN_TRIANGULATION_BASELINE_M_V1)
		.map((q) => (Math.acos(Math.min(1, Math.abs(dot(p.direction, q.direction)))) * 180) / Math.PI));
	if (separated.length === 0) throw new Error('GEOMETRY_NO_BASELINE');
	const widestDeg = Math.max(...separated);
	if (!(widestDeg >= MIN_TRIANGULATION_ANGLE_DEG_V1)) throw new Error('GEOMETRY_RAYS_NEARLY_PARALLEL');

	// Sum of (I - d dᵀ) X = sum of (I - d dᵀ) o, solved by Cramer's rule.
	const a = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
	const b = [0, 0, 0];
	for (const { centre, direction } of rays) {
		for (let i = 0; i < 3; i++) {
			for (let j = 0; j < 3; j++) {
				const k = (i === j ? 1 : 0) - direction[i]! * direction[j]!;
				a[i]![j]! += k;
				b[i]! += k * centre[j]!;
			}
		}
	}
	const det = (m: number[][]) =>
		m[0]![0]! * (m[1]![1]! * m[2]![2]! - m[1]![2]! * m[2]![1]!) -
		m[0]![1]! * (m[1]![0]! * m[2]![2]! - m[1]![2]! * m[2]![0]!) +
		m[0]![2]! * (m[1]![0]! * m[2]![1]! - m[1]![1]! * m[2]![0]!);
	const whole = det(a);
	const point = [0, 1, 2].map((col) =>
		det(a.map((row, i) => row.map((value, j) => (j === col ? b[i]! : value)))) / whole) as unknown as Point3V1;

	// reprojectionErrorV1 throws if the solution lands behind any camera.
	return { point, widestRayAngleDeg: widestDeg, reprojection: reprojectionErrorV1(point, observations) };
}

export interface MeasurementEndpointV1 {
	position: ScenePositionV1;
	/** One standard deviation of the position, in metres. */
	sigmaM: number;
	/** 0 synthetic, 1 inferred, 2 observed. Only observed positions can be measured. */
	sourceClass: 0 | 1 | 2;
	evidenceRef: string;
	sourceRevision: string;
}

/**
 * Distance between two calibrated scene positions. Camera-frame (illustrative) positions cannot be
 * measured. The caller vouches for sourceClass and the calibration review; neither is checked against
 * a registry here. sigmaM assumes the two position errors are independent and the same in every direction.
 */
export function measureDistanceV1(from: MeasurementEndpointV1, to: MeasurementEndpointV1) {
	const positions = [from, to].map((end) => scenePositionV1Schema.parse(end.position));
	assertSameSceneFrameV1(positions);
	if (from.position.space !== 'SCENE_GROUND_METERS') throw new Error('MEASUREMENT_NEEDS_CALIBRATED_FRAME');
	for (const end of [from, to]) {
		if (end.sourceClass !== 2) throw new Error('MEASUREMENT_NEEDS_OBSERVED_SOURCE');
		if (!(Number.isFinite(end.sigmaM) && end.sigmaM > 0)) throw new Error('MEASUREMENT_UNCERTAINTY_REQUIRED');
		if (!end.evidenceRef.trim() || !end.sourceRevision.trim()) throw new Error('MEASUREMENT_EVIDENCE_REQUIRED');
	}
	const [p, q] = [from.position.position, to.position.position];
	return {
		distanceM: Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]),
		sigmaM: Math.hypot(from.sigmaM, to.sigmaM),
		calibrationRevisionId: from.position.calibrationRevisionId,
		evidence: [from, to].map(({ evidenceRef, sourceRevision }) => ({ evidenceRef, sourceRevision })),
	};
}
