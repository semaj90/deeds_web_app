/**
 * Camera spline for the synthetic scene encoder: JSON import and export of camera points,
 * Catmull-Rom sampling, conversion to the encoder keyframe track and suggested framing angles.
 * Pure: no renderer and no DOM. Coordinates are synthetic scene units, not measurements.
 */
import { CatmullRomCurve3, Matrix4, Quaternion, Vector3 } from 'three';
import { z } from 'zod';
import { sceneCameraTrackV1Schema, type SceneCameraTrackV1 } from './scene-camera-cue-v1.js';
import {
	ENCODER_DURATION_MS_V1, ENCODER_FPS_V1, ENCODER_MAX_DURATION_MS_V1, ENCODER_MAX_KEYS_V1, ENCODER_MIN_KEYS_V1,
	ENCODER_TRACK_V1, frameKeyTimeV1, isEncoderDurationV1
} from './scene-encoder-keyframes-v1.js';

export const CAMERA_SPLINE_SCHEMA_V1 = 'scene-camera-spline-v1';
/** Every point is a keyframe and survives conversion, so the point cap is the encoder key cap. */
export const CAMERA_SPLINE_MAX_POINTS_V1 = ENCODER_MAX_KEYS_V1;
export const CAMERA_SPLINE_MAX_BYTES_V1 = 64 * 1024;
export const CAMERA_SPLINE_DEFAULT_FOV_V1 = 45;
export const CAMERA_NEAR_V1 = 0.1;
export const CAMERA_FAR_V1 = 500;
const LIMIT = 500;

const coord = z.number().finite().min(-LIMIT).max(LIMIT);
const vec3 = z.tuple([coord, coord, coord]);

export type CameraProjectionV1 = 'perspective' | 'orthographic';
const part = z.number().finite().min(-1.001).max(1.001);
/** Allowed error in |q| for authored points. Looser than the 0.001 of a recorded camera. */
export const CAMERA_SPLINE_QUATERNION_TOLERANCE_V1 = 0.01;

/**
 * One camera keyframe, with the same pose limits as the project schema. `quaternion` (x, y, z, w)
 * is the orientation; without it the camera looks at `lookAt`. `t` is milliseconds from the start.
 */
export const cameraSplinePointV1Schema = z
	.object({
		position: vec3,
		lookAt: vec3,
		fov: z.number().min(10).max(120).optional(),
		quaternion: z.tuple([part, part, part, part])
			.refine((value) => {
				const q = value as unknown as [number, number, number, number];
				return Math.abs(Math.hypot(q[0], q[1], q[2], q[3]) - 1) < CAMERA_SPLINE_QUATERNION_TOLERANCE_V1;
			}, 'quaternion is not unit length').optional(),
		projection: z.enum(['perspective', 'orthographic']).optional(),
		orthoHeight: z.number().min(0.01).max(1000).optional(),
		t: z.number().int().min(0).max(ENCODER_MAX_DURATION_MS_V1).optional()
	})
	.strict()
	.refine((p) => p.position.some((v, axis) => v !== p.lookAt[axis]), { message: 'position equals lookAt' })
	.refine((p) => p.projection !== 'orthographic' || p.orthoHeight !== undefined, { message: 'orthographic needs orthoHeight' });
type Triple = [number, number, number];
const asTriple = (value: readonly number[]): Triple => [value[0]!, value[1]!, value[2]!];
// Written out because this project's non-strict TypeScript infers zod tuple members as optional.
export type CameraSplinePointV1 = {
	position: Triple;
	lookAt: Triple;
	fov?: number;
	quaternion?: [number, number, number, number];
	projection?: CameraProjectionV1;
	orthoHeight?: number;
	t?: number;
};
const parsePoint = (value: unknown) => cameraSplinePointV1Schema.parse(value) as CameraSplinePointV1;
export type TimedCameraPointV1 = CameraSplinePointV1 & { t: number };

/** Either no point has a time, or all do and they increase. */
const timesAreValid = (points: readonly CameraSplinePointV1[]) =>
	points.every((p) => p.t === undefined) ||
	points.every((p, i) => p.t !== undefined && (i === 0 || p.t > points[i - 1]!.t!));

export const cameraSplineDocumentV1Schema = z
	.object({
		schema: z.literal(CAMERA_SPLINE_SCHEMA_V1),
		points: z.array(cameraSplinePointV1Schema).min(ENCODER_MIN_KEYS_V1).max(CAMERA_SPLINE_MAX_POINTS_V1)
			.refine((points) => timesAreValid(points as CameraSplinePointV1[]), 'give every point a time, in increasing order, or none')
	})
	.strict();

export function parseCameraSplineV1(text: string): CameraSplinePointV1[] {
	if (new TextEncoder().encode(text).length > CAMERA_SPLINE_MAX_BYTES_V1) throw Error('Camera spline exceeds 64 KiB');
	let raw: unknown;
	try {
		raw = JSON.parse(text);
	} catch {
		throw Error('Camera spline is not valid JSON');
	}
	const parsed = cameraSplineDocumentV1Schema.safeParse(raw);
	if (!parsed.success) {
		const issue = parsed.error.issues[0]!;
		throw Error(`Invalid camera spline at ${issue.path.join('.') || 'root'}: ${issue.message}`);
	}
	return parsed.data.points as CameraSplinePointV1[];
}

export function serializeCameraSplineV1(points: readonly CameraSplinePointV1[]): string {
	return JSON.stringify(cameraSplineDocumentV1Schema.parse({ schema: CAMERA_SPLINE_SCHEMA_V1, points }), null, 2);
}

export function splineFromKeyframesV1(keys: SceneCameraTrackV1['keyframes']): CameraSplinePointV1[] {
	return keys.map(({ position, lookAt, fov }) => ({ position: [...position] as Triple, lookAt: [...lookAt] as Triple, fov }));
}

/** Rounds to 4 decimals and keeps the value inside the pose limits. */
const tidy = (v: number) => Math.round(Math.min(LIMIT, Math.max(-LIMIT, v)) * 1e4) / 1e4 + 0;
const triple = (v: { x: number; y: number; z: number }): [number, number, number] => [tidy(v.x), tidy(v.y), tidy(v.z)];

function curveOf(points: readonly (readonly [number, number, number])[]) {
	return new CatmullRomCurve3(points.map((p) => new Vector3(...p)), false, 'centripetal');
}

/** Floored whole millisecond of the nearest output frame. */
export function cameraKeyTimeV1(ms: number, fps: number = ENCODER_FPS_V1): number {
	return Math.floor((Math.round((ms * fps) / 1000) * 1000) / fps);
}

/** Gives every point a time. Points without one are spread evenly over the clip. */
export function timedCameraPointsV1(
	points: readonly CameraSplinePointV1[],
	durationMs = ENCODER_DURATION_MS_V1
): TimedCameraPointV1[] {
	if (!isEncoderDurationV1(durationMs)) throw Error('Duration must be 8 to 20 whole seconds');
	if (!timesAreValid(points)) throw Error('Give every point a time, in increasing order, or none');
	const last = Math.max(1, points.length - 1);
	const timed = points.map((p, i) => ({ ...p, t: p.t ?? cameraKeyTimeV1((i * durationMs) / last) }));
	if (timed.some((p) => p.t > durationMs)) throw Error('A camera point is past the end of the clip');
	return timed;
}

/** Orientation of a camera at `position` looking at `lookAt`, +Y up (-Z up when looking straight down). */
function lookQuaternion(position: readonly [number, number, number], lookAt: readonly [number, number, number]): Quaternion {
	const down = Math.hypot(lookAt[0] - position[0], lookAt[2] - position[2]) < 1e-6;
	const matrix = new Matrix4().lookAt(
		new Vector3(...position), new Vector3(...lookAt), new Vector3(0, down ? 0 : 1, down ? -1 : 0)
	);
	return new Quaternion().setFromRotationMatrix(matrix);
}

export type EvaluatedCameraV1 = {
	position: [number, number, number];
	lookAt: [number, number, number];
	quaternion: [number, number, number, number];
	fov: number;
	near: number;
	far: number;
	/** World height of the view. 0 for a perspective camera. */
	orthoHeight: number;
	projection: CameraProjectionV1;
	/** Last keyframe at or before the time. */
	keyIndex: number;
};

/**
 * Sampler over clip time. Each segment is evaluated on its own clock, so a keyframe is reached
 * exactly at its time: centripetal Catmull-Rom for position and target, quaternion slerp for
 * orientation, linear FOV and ortho height. A projection switches at its keyframe, without
 * blending. The ends are held.
 */
export function cameraPathSamplerV1(
	points: readonly CameraSplinePointV1[],
	durationMs = ENCODER_DURATION_MS_V1
): (ms: number) => EvaluatedCameraV1 {
	if (!points.length) throw Error('No camera points');
	const keys = timedCameraPointsV1(points, durationMs).map((p) => ({
		...p,
		turn: p.quaternion ? new Quaternion(...p.quaternion).normalize() : lookQuaternion(p.position, p.lookAt)
	}));
	const n = keys.length;
	const positions = n > 1 ? curveOf(keys.map((k): Triple => asTriple(k.position))) : null;
	const targets = n > 1 ? curveOf(keys.map((k): Triple => asTriple(k.lookAt))) : null;

	const pose = (i: number, u: number): EvaluatedCameraV1 => {
		const a = keys[i]!;
		const b = keys[i + 1] ?? a;
		const x = n > 1 ? (i + u) / (n - 1) : 0;
		const mix = (from: number, to: number) => from + (to - from) * u;
		const turn = new Quaternion().slerpQuaternions(a.turn, b.turn, u);
		const projection = a.projection ?? 'perspective';
		return {
			position: u === 0 || !positions ? asTriple(a.position) : triple(positions.getPoint(x)),
			lookAt: u === 0 || !targets ? asTriple(a.lookAt) : triple(targets.getPoint(x)),
			quaternion: [turn.x, turn.y, turn.z, turn.w],
			fov: mix(a.fov ?? CAMERA_SPLINE_DEFAULT_FOV_V1, b.fov ?? CAMERA_SPLINE_DEFAULT_FOV_V1),
			near: CAMERA_NEAR_V1,
			far: CAMERA_FAR_V1,
			orthoHeight: projection === 'orthographic'
				? mix(a.orthoHeight!, b.projection === 'orthographic' ? b.orthoHeight! : a.orthoHeight!)
				: 0,
			projection,
			keyIndex: i
		};
	};

	return (ms) => {
		let i = 0;
		// Within a millisecond counts as on the key: stored times are whole, frame times are not.
		while (i < n - 1 && keys[i + 1]!.t - ms < 1) i++;
		const a = keys[i]!;
		const b = keys[i + 1];
		return pose(i, b && ms - a.t >= 1 ? (ms - a.t) / (b.t - a.t) : 0);
	};
}

/**
 * Apply an evaluated pose to a three.js camera of the matching kind, projected for the given
 * output size (use the export dimensions, not the canvas, when rendering frames).
 */
export function applyEvaluatedCameraV1(
	camera: {
		position: { set(x: number, y: number, z: number): unknown };
		quaternion: { set(x: number, y: number, z: number, w: number): unknown };
		near: number; far: number; zoom: number;
		fov?: number; aspect?: number; left?: number; right?: number; top?: number; bottom?: number;
		updateProjectionMatrix(): void;
	},
	pose: EvaluatedCameraV1,
	width: number,
	height: number
): void {
	const ortho = camera.top !== undefined;
	if (ortho !== (pose.projection === 'orthographic')) throw Error('Camera kind does not match the pose');
	camera.position.set(...pose.position);
	camera.quaternion.set(...pose.quaternion);
	camera.near = pose.near;
	camera.far = pose.far;
	camera.zoom = 1;
	if (ortho) {
		const half = pose.orthoHeight / 2;
		camera.top = half;
		camera.bottom = -half;
		camera.right = (half * width) / height;
		camera.left = -camera.right;
	} else {
		camera.fov = pose.fov;
		camera.aspect = width / height;
	}
	camera.updateProjectionMatrix();
}

/**
 * The same path as at most 16 encoder keys (position and target only, on the 30 fps grid).
 * Every point stays a key. Play it with 'linear' easing: 'cubic-in-out' would stop on every key.
 * Roll and orthographic projection are not representable there.
 */
export function splineToCameraTrackV1(
	points: readonly CameraSplinePointV1[],
	durationMs = ENCODER_DURATION_MS_V1
): SceneCameraTrackV1 {
	const valid = cameraSplineDocumentV1Schema.parse({ schema: CAMERA_SPLINE_SCHEMA_V1, points }).points as CameraSplinePointV1[];
	const timed = timedCameraPointsV1(valid, durationMs);
	const sample = cameraPathSamplerV1(timed, durationMs);
	const onGrid = (ms: number) => frameKeyTimeV1(Math.round((ms * ENCODER_FPS_V1) / 1000), durationMs);
	const steps = Math.floor((ENCODER_MAX_KEYS_V1 - 1) / (timed.length - 1));
	// Key time on the grid, to the clip time it is sampled at.
	const times = new Map<number, number>();
	// Points first, so an in-between sample never takes a point's slot. A point keeps its own
	// value when the grid moves its time slightly.
	for (const p of timed) {
		if (times.has(onGrid(p.t))) throw Error('Two camera points are closer than one 30 fps key step');
		times.set(onGrid(p.t), p.t);
	}
	timed.forEach((a, i) => {
		const b = timed[i + 1];
		for (let step = 1; b && step < steps; step++) {
			const t = onGrid(a.t + ((b.t - a.t) * step) / steps);
			if (!times.has(t)) times.set(t, t);
		}
	});
	const keyframes = [...times].sort((a, b) => a[0] - b[0]).map(([t, at]) => {
		const { position, lookAt, fov } = sample(at);
		if (position.every((v, axis) => v === lookAt[axis])) throw Error('The camera path crosses its own target');
		return { t, position, lookAt, fov };
	});
	return sceneCameraTrackV1Schema.parse({ beatId: ENCODER_TRACK_V1.beatId, keyframes });
}

/** The current view of a three.js camera and its orbit target, as an untimed keyframe. */
export function cameraPointFromViewV1(
	camera: {
		position: { x: number; y: number; z: number };
		quaternion: { x: number; y: number; z: number; w: number };
		fov?: number; top?: number; bottom?: number; zoom?: number;
	},
	target: { x: number; y: number; z: number }
): CameraSplinePointV1 {
	const q = camera.quaternion;
	if (camera.top !== undefined && !((camera.zoom ?? 1) > 0)) throw Error('Orthographic zoom must be above 0');
	const unit = (v: number) => Math.round(v * 1e6) / 1e6 + 0;
	return parsePoint({
		position: triple(camera.position),
		lookAt: triple(target),
		quaternion: [unit(q.x), unit(q.y), unit(q.z), unit(q.w)],
		...(camera.top === undefined
			? { projection: 'perspective', fov: tidy(camera.fov!) }
			: { projection: 'orthographic', orthoHeight: tidy((camera.top - camera.bottom!) / (camera.zoom ?? 1)) })
	});
}

export const SUGGESTED_VIEWS_V1 = ['front', 'left', 'right', 'top', 'isometric'] as const;
export type SuggestedViewV1 = (typeof SUGGESTED_VIEWS_V1)[number];
type Box = { min: { x: number; y: number; z: number }; max: { x: number; y: number; z: number } };
type Axis = [number, number, number];

const R2 = Math.SQRT1_2;
const R3 = 1 / Math.sqrt(3);
const R6 = 1 / Math.sqrt(6);
/** Direction from the box to the camera, then screen right and screen up. */
const VIEW_AXES: Record<SuggestedViewV1, [Axis, Axis, Axis]> = {
	front: [[0, 0, 1], [1, 0, 0], [0, 1, 0]],
	left: [[-1, 0, 0], [0, 0, 1], [0, 1, 0]],
	right: [[1, 0, 0], [0, 0, -1], [0, 1, 0]],
	// Slightly off the pole, so the up vector stays +Y for orbit controls.
	top: [[0, 1, 1e-3], [1, 0, 0], [0, 0, -1]],
	isometric: [[R3, R3, R3], [R2, 0, -R2], [-R6, 2 * R6, -R6]]
};

/**
 * A camera point that fits a world-space bounding box (a THREE.Box3 works). "Front" looks from
 * +Z, "right" from +X, "left" from -X, "top" from +Y with -Z up the screen.
 */
export function frameBoundingBoxV1(
	box: Box,
	view: SuggestedViewV1,
	{
		projection = 'perspective' as CameraProjectionV1,
		fov = CAMERA_SPLINE_DEFAULT_FOV_V1,
		aspect = 16 / 9,
		margin = 1.15
	} = {}
): CameraSplinePointV1 {
	const lo = [box.min.x, box.min.y, box.min.z];
	const hi = [box.max.x, box.max.y, box.max.z];
	if (![...lo, ...hi, aspect, margin].every(Number.isFinite) || lo.some((v, i) => v > hi[i]!) || aspect <= 0) {
		throw Error('Empty or invalid bounding box');
	}
	const half = lo.map((v, i) => (hi[i]! - v) / 2);
	const center = lo.map((v, i) => (v + hi[i]!) / 2);
	const [direction, right, up] = VIEW_AXES[view];
	const extent = (axis: Axis) => axis.reduce((sum, v, i) => sum + Math.abs(v) * half[i]!, 0);
	const depth = extent(direction), width = extent(right), height = extent(up);
	const tan = Math.tan((fov * Math.PI) / 360);
	const distance = projection === 'orthographic'
		? depth + Math.max(1, width, height)
		: Math.max(0.5, Math.max(height / tan, width / (tan * aspect)) * margin) + depth;
	const position = center.map((v, i) => v + direction[i]! * distance);
	if ([...position, ...center].some((v) => Math.abs(v) > LIMIT) || distance + depth > CAMERA_FAR_V1) {
		throw Error('Mesh is too large or far to frame');
	}
	const at = triple({ x: position[0]!, y: position[1]!, z: position[2]! });
	const lookAt = triple({ x: center[0]!, y: center[1]!, z: center[2]! });
	const turn = lookQuaternion(at, lookAt);
	return parsePoint({
		position: at,
		lookAt,
		quaternion: [turn.x, turn.y, turn.z, turn.w],
		projection,
		...(projection === 'orthographic'
			? { orthoHeight: tidy(Math.max(0.5, Math.max(height, width / aspect) * 2 * margin)) }
			: { fov })
	});
}
