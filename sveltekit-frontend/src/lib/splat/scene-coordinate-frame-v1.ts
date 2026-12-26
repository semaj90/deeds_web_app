/**
 * POP-03: one scene coordinate frame. Metres, Y up (the scene document's GLTF_Y_UP_METERS),
 * origin on the reviewed ground plane. Without a reviewed calibration a position stays
 * camera-frame and illustrative; it is never silently promoted into the scene frame.
 *
 * Ground-plane (u, v) maps to (x, 0, z) = (u - originU, 0, originV - v), the same as
 * ReviewedWalkPreview. Plane +v is counter-clockwise from +u seen from above, like reference
 * maps (x east / y north -> (east, 0, -north)). Operators define the plane axes, so a plane
 * measured clockwise appears mirrored.
 *
 * Pure module.
 */
import { z } from 'zod';
import { roundSceneMetresV1 } from './observation-placeholder-binding-v1';

export const SCENE_COORDINATE_FRAME_V1 = Object.freeze({
	coordinateFrame: 'GLTF_Y_UP_METERS',
	units: 'meters',
	up: '+Y',
	origin: 'REVIEWED_GROUND_PLANE',
} as const);

const finite = z.number().finite().min(-10_000).max(10_000);
const vec3 = z.tuple([finite, finite, finite]) as unknown as z.ZodType<[number, number, number]>;
const vec2 = z.tuple([finite, finite]) as unknown as z.ZodType<[number, number]>;

export const reviewedGroundFrameV1Schema = z.object({
	calibrationRevisionId: z.string().uuid(),
	/** Calibration-plane metres that become the scene origin. */
	originPlaneM: vec2,
}).strict();
export type ReviewedGroundFrameV1 = z.infer<typeof reviewedGroundFrameV1Schema>;

export const scenePositionV1Schema = z.discriminatedUnion('space', [
	z.object({ space: z.literal('SCENE_GROUND_METERS'), position: vec3, calibrationRevisionId: z.string().uuid() }).strict(),
	z.object({ space: z.literal('CAMERA_ILLUSTRATIVE'), position: vec3, label: z.literal('illustrative') }).strict(),
]);
export type ScenePositionV1 = z.infer<typeof scenePositionV1Schema>;

const rounded = (x: number, y: number, z_: number): [number, number, number] =>
	[roundSceneMetresV1(x), roundSceneMetresV1(y), roundSceneMetresV1(z_)];

export function groundPlaneToScenePositionV1(frame: unknown, planeM: readonly [number, number], heightM = 0): ScenePositionV1 {
	const { calibrationRevisionId, originPlaneM } = reviewedGroundFrameV1Schema.parse(frame);
	return scenePositionV1Schema.parse({
		space: 'SCENE_GROUND_METERS',
		calibrationRevisionId,
		position: rounded(planeM[0] - originPlaneM[0], heightM, originPlaneM[1] - planeM[1]),
	});
}

/** Camera-frame metres (for example a placeholder binding's xM, yM, zM) stay labelled illustrative. */
export function cameraIllustrativePositionV1(position: readonly [number, number, number]): ScenePositionV1 {
	return scenePositionV1Schema.parse({ space: 'CAMERA_ILLUSTRATIVE', label: 'illustrative', position: rounded(...position) });
}

export function mapEastNorthToSceneV1([east, north]: readonly [number, number], heightM = 0): [number, number, number] {
	return vec3.parse(rounded(east, heightM, -north));
}

/**
 * Right-handed ENU (X east, Y north, Z up) -> GLTF/Three.js Y-up world (X east, Y up, Z south).
 * Matrix [[1,0,0],[0,0,1],[0,-1,0]] has determinant +1 (pure rotation, zero reflection).
 */
export const ENU_TO_WORLD_MATRIX_V1 = Object.freeze([
	[1, 0, 0],
	[0, 0, 1],
	[0, -1, 0],
] as const);

export function enuToWorldV1(east: number, north: number, up: number): [number, number, number] {
	return vec3.parse([east, up, -north]);
}

/** Inverse of enuToWorldV1: Three.js Y-up (x, y, z) -> ENU (east=x, north=-z, up=y). */
export function worldToEnuV1(x: number, y: number, z: number): [number, number, number] {
	return vec3.parse([x, -z, y]);
}

/** Convert a Z-up right-handed vector (e.g. Blender/COLMAP/Splat Z-up) to GLTF Y-up (+90°/-90° pure rotation, det +1). */
export function zUpToWorldYUpV1(x: number, y: number, z: number): [number, number, number] {
	return vec3.parse([x, z, -y]);
}

/** Compute the determinant of a 3x3 row-major matrix to guard against accidental reflections (det = -1). */
export function matrix3DeterminantV1(m: readonly [
	readonly [number, number, number],
	readonly [number, number, number],
	readonly [number, number, number],
]): number {
	const [a, b, c] = m[0];
	const [d, e, f] = m[1];
	const [g, h, i] = m[2];
	return a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
}

export function assertRightHandedFrameV1(m: readonly [
	readonly [number, number, number],
	readonly [number, number, number],
	readonly [number, number, number],
]): void {
	const det = matrix3DeterminantV1(m);
	if (Math.abs(det - 1) > 1e-9) {
		throw new Error(`SCENE_FRAME_NOT_RIGHT_HANDED:det=${det}`);
	}
}

/** Positions may be combined only within one space and one calibration revision. */
export function assertSameSceneFrameV1(positions: readonly ScenePositionV1[]): void {
	const keys = new Set(positions.map((p) => (p.space === 'SCENE_GROUND_METERS' ? `${p.space}:${p.calibrationRevisionId}` : p.space)));
	if (keys.size > 1) throw new Error('SCENE_FRAME_MIXED');
}
