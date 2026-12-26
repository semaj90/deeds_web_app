/**
 * POP-03: one scene coordinate frame. Metres, Y up (the scene document's GLTF_Y_UP_METERS),
 * origin on the reviewed ground plane. Without a reviewed calibration a position stays
 * camera-frame and illustrative; it is never silently promoted into the scene frame.
 *
 * Ground-plane (u, v) maps to (x, 0, z) = (u - originU, 0, v - originV), the mapping
 * ReviewedWalkPreview and the timed walk path already use. Calibration plane axes are
 * operator-defined, so their handedness is not guaranteed by this module.
 * Reference maps use x east / y north, which maps to (east, 0, -north).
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
		position: rounded(planeM[0] - originPlaneM[0], heightM, planeM[1] - originPlaneM[1]),
	});
}

/** Camera-frame metres (for example a placeholder binding's xM, yM, zM) stay labelled illustrative. */
export function cameraIllustrativePositionV1(position: readonly [number, number, number]): ScenePositionV1 {
	return scenePositionV1Schema.parse({ space: 'CAMERA_ILLUSTRATIVE', label: 'illustrative', position: rounded(...position) });
}

export function mapEastNorthToSceneV1([east, north]: readonly [number, number], heightM = 0): [number, number, number] {
	return vec3.parse(rounded(east, heightM, -north));
}

/** Positions may be combined only within one space and one calibration revision. */
export function assertSameSceneFrameV1(positions: readonly ScenePositionV1[]): void {
	const keys = new Set(positions.map((p) => (p.space === 'SCENE_GROUND_METERS' ? `${p.space}:${p.calibrationRevisionId}` : p.space)));
	if (keys.size > 1) throw new Error('SCENE_FRAME_MIXED');
}
