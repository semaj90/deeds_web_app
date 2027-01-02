/**
 * Object spline motion for the synthetic scene encoder. Pure: no renderer and no DOM.
 * A binding links a catalog concept to a motion profile and a ground path. Every frame is a
 * function of the time alone, so preview, export and reopen agree. Nothing here is physics.
 */
import { CatmullRomCurve3, Vector3 } from 'three';
import { z } from 'zod';
import { humanCoco17PoseSchemaV1 } from '$lib/shared/pose-skeleton-schema-v1.js';
import type { AnimationClipActionV1 } from '$lib/courtroom/animation-clip-registry-v1.js';

export const SCENE_MOTION_MAX_V1 = 8;
export const SCENE_MOTION_MAX_POINTS_V1 = 16;
export const SCENE_MOTION_MIN_SEGMENT_V1 = 0.05;
export const VEHICLE_WHEEL_RADIUS_V1 = 0.42;
export const HUMANOID_STRIDE_V1 = 1.4;

/** Catalog concept IDs per profile. The spec checks that each one exists in the catalog. */
export const SCENE_MOTION_PROFILES_V1 = {
	humanoid: { conceptId: 'pa:actor.representation.neutral-humanoid', label: 'Neutral humanoid' },
	vehicle: { conceptId: 'pa:geometry.composite.vehicle-proxy', label: 'Sedan proxy' }
} as const;
export const SCENE_MOTION_PATH_CONCEPT_V1 = 'pa:event.motion.path-spline';
export type SceneMotionProfileV1 = keyof typeof SCENE_MOTION_PROFILES_V1;
export const motionLandmarksV1 = {
	humanoid: humanCoco17PoseSchemaV1.joints.map(j => j.name),
	vehicle: ['front_bumper', 'rear_bumper', 'front_left_wheel', 'front_right_wheel', 'rear_left_wheel', 'rear_right_wheel']
} satisfies Record<SceneMotionProfileV1, readonly string[]>;

const coord = z.number().min(-500).max(500);
const ms = z.number().int().min(0).max(20000);

export const sceneMotionBindingV1Schema = z.object({
	objectId: z.string().regex(/^motion\/[a-z0-9-]{1,32}$/),
	conceptId: z.string().max(96),
	motionConceptId: z.literal(SCENE_MOTION_PATH_CONCEPT_V1),
	profile: z.enum(['humanoid', 'vehicle']),
	landmark: z.string().max(32).optional(),
	path: z.object({
		splineType: z.literal('centripetal-catmull-rom'),
		points: z.array(z.tuple([coord, coord, coord])).min(2).max(SCENE_MOTION_MAX_POINTS_V1),
		startMs: ms,
		endMs: ms,
		// Optional clip time per point; null leaves that point to arc-length speed.
		pointMs: z.array(ms.nullable()).max(SCENE_MOTION_MAX_POINTS_V1).optional(),
		speedMode: z.literal('arc-length')
	}).strict(),
	// Physics is reserved. Only the disabled form is accepted until a simulation owner exists.
	physics: z.object({ enabled: z.literal(false), bodyType: z.literal('kinematic') }).strict(),
	authority: z.literal('ILLUSTRATIVE_ONLY')
}).strict().superRefine((b, ctx) => {
	if (b.landmark !== undefined && !motionLandmarksV1[b.profile].some(name => name === b.landmark)) {
		ctx.addIssue({ code: 'custom', path: ['landmark'], message: 'Unknown landmark for this actor' });
	}
	if (b.conceptId !== SCENE_MOTION_PROFILES_V1[b.profile].conceptId) {
		ctx.addIssue({ code: 'custom', path: ['conceptId'], message: 'Concept does not match the motion profile' });
	}
	if (b.path.endMs <= b.path.startMs) ctx.addIssue({ code: 'custom', path: ['path'], message: 'Motion must end after it starts' });
	const { pointMs, startMs, endMs } = b.path;
	if (pointMs) {
		if (pointMs.length !== b.path.points.length) ctx.addIssue({ code: 'custom', path: ['path', 'pointMs'], message: 'Point times must match the number of points' });
		const times = pointMs.filter((t): t is number => t !== null);
		if (times.some((t, i) => t < startMs || t > endMs || (i > 0 && t <= times[i - 1]!))) {
			ctx.addIssue({ code: 'custom', path: ['path', 'pointMs'], message: 'Point times must increase and stay between start and end' });
		}
	}
	const points = b.path.points as unknown as [number, number, number][];
	if (points.some((p, i) => i > 0 && Math.hypot(p[0] - points[i - 1]![0], p[1] - points[i - 1]![1], p[2] - points[i - 1]![2]) < SCENE_MOTION_MIN_SEGMENT_V1)) {
		ctx.addIssue({ code: 'custom', path: ['path', 'points'], message: 'Neighbouring path points are too close' });
	}
});

// Written out because this project's non-strict TypeScript infers zod tuple members as optional.
export type SceneMotionBindingV1 = {
	objectId: string;
	conceptId: string;
	motionConceptId: typeof SCENE_MOTION_PATH_CONCEPT_V1;
	profile: SceneMotionProfileV1;
	landmark?: string;
	path: { splineType: 'centripetal-catmull-rom'; points: [number, number, number][]; startMs: number; endMs: number; pointMs?: (number | null)[]; speedMode: 'arc-length' };
	physics: { enabled: false; bodyType: 'kinematic' };
	authority: 'ILLUSTRATIVE_ONLY';
};

export function motionBindingV1(
	objectId: string, profile: SceneMotionProfileV1, points: [number, number, number][], startMs: number, endMs: number
): SceneMotionBindingV1 {
	return sceneMotionBindingV1Schema.parse({
		objectId, profile, conceptId: SCENE_MOTION_PROFILES_V1[profile].conceptId, motionConceptId: SCENE_MOTION_PATH_CONCEPT_V1,
		path: { splineType: 'centripetal-catmull-rom', points, startMs, endMs, speedMode: 'arc-length' },
		physics: { enabled: false, bodyType: 'kinematic' }, authority: 'ILLUSTRATIVE_ONLY'
	}) as SceneMotionBindingV1;
}

export type SceneMotionPoseV1 = {
	position: [number, number, number];
	/** Radians about +Y for a model whose forward direction is local +Z. */
	yaw: number;
	/** Distance covered along the path, in scene units. */
	distance: number;
	action: Extract<AnimationClipActionV1, 'idle' | 'walk'>;
};

export function createMotionSamplerV1(binding: SceneMotionBindingV1) {
	const { points, startMs, endMs, pointMs } = binding.path;
	const curve = new CatmullRomCurve3(points.map((p) => new Vector3(...p)), false, 'centripetal');
	curve.arcLengthDivisions = 512;
	const length = curve.getLength();
	// (time, distance) anchors: speed is constant between neighbours.
	const lengths = curve.getLengths();
	const distanceAtPoint = (i: number) => {
		const k = (i / (points.length - 1)) * (lengths.length - 1);
		const low = Math.floor(k);
		return lengths[low]! + (lengths[Math.min(low + 1, lengths.length - 1)]! - lengths[low]!) * (k - low);
	};
	const anchors: [number, number][] = [[startMs, 0]];
	pointMs?.forEach((t, i) => { if (t !== null) anchors.push([t, distanceAtPoint(i)]); });
	anchors.push([endMs, length]);
	const tangent = new Vector3();
	const position = new Vector3();
	return {
		length,
		curve,
		/** Clip time at which the object reaches each path point. */
		pointTimes: points.map((_, i) => {
			const d = distanceAtPoint(i);
			const next = Math.max(1, anchors.findIndex(([, distance]) => distance >= d - 1e-6));
			const [t0, d0] = anchors[next - 1]!;
			const [t1, d1] = anchors[next]!;
			return Math.round(d1 > d0 ? t0 + ((t1 - t0) * (d - d0)) / (d1 - d0) : t1);
		}),
		/** Invert the same authored time/distance anchors used by at(), including pointMs timing. */
		timeAtDistance(distance: number): number {
			const d = Math.min(length, Math.max(0, Number.isFinite(distance) ? distance : 0));
			const next = Math.max(1, anchors.findIndex(([, anchorDistance]) => anchorDistance >= d - 1e-6));
			const [t0, d0] = anchors[next - 1]!;
			const [t1, d1] = anchors[next]!;
			return Math.round(d1 > d0 ? t0 + ((t1 - t0) * (d - d0)) / (d1 - d0) : t1);
		},
		at(timeMs: number): SceneMotionPoseV1 {
			const t = Math.min(endMs, Math.max(startMs, timeMs));
			const next = Math.max(1, anchors.findIndex(([time]) => time >= t));
			const [t0, d0] = anchors[next - 1]!;
			const [t1, d1] = anchors[next]!;
			const distance = t1 > t0 ? d0 + ((d1 - d0) * (t - t0)) / (t1 - t0) : d1;
			const u = Math.min(1, Math.max(0, distance / length));
			curve.getPointAt(u, position);
			curve.getTangentAt(u, tangent);
			return {
				position: [position.x, position.y, position.z],
				yaw: Math.atan2(tangent.x, tangent.z),
				distance,
				action: timeMs > startMs && timeMs < endMs && d1 > d0 ? 'walk' : 'idle'
			};
		}
	};
}

/** Ideal no-slip rolling. */
export const wheelAngleV1 = (distance: number, radius = VEHICLE_WHEEL_RADIUS_V1) => distance / radius;

/** Procedural in-place joint angles. The path owns root translation; these never move the root. */
export function humanoidJointsV1(pose: Pick<SceneMotionPoseV1, 'action' | 'distance'>, timeMs: number) {
	if (pose.action === 'walk') {
		const swing = Math.sin((pose.distance / HUMANOID_STRIDE_V1) * Math.PI * 2) * 0.6;
		return { leftLeg: swing, rightLeg: -swing, leftArm: -swing * 0.7, rightArm: swing * 0.7, headTurn: 0 };
	}
	const sway = Math.sin((timeMs / 1000) * Math.PI * 0.5);
	return { leftLeg: 0, rightLeg: 0, leftArm: sway * 0.04, rightArm: -sway * 0.04, headTurn: sway * 0.35 };
}

/** Keeps the share of the clip each motion covers when the clip length changes. */
export function retimeMotionsV1(motions: readonly SceneMotionBindingV1[], fromMs: number, toMs: number): SceneMotionBindingV1[] {
	const scale = (t: number) => Math.min(toMs, Math.round((t * toMs) / fromMs));
	return motions.map((m) => {
		let last = -1;
		// Rounding can merge two times when the clip shrinks; the later one is dropped.
		const pointMs = m.path.pointMs?.map((t) => {
			if (t === null || scale(t) <= last) return null;
			return (last = scale(t));
		});
		return { ...m, path: { ...m.path, startMs: scale(m.path.startMs), endMs: scale(m.path.endMs), ...(pointMs && { pointMs }) } };
	});
}

export const SCENE_MOTION_DEMO_DURATION_MS_V1 = 20000;

/** Two independent object paths and one camera path over 20 s. Authored, not measured. */
export function motionDemoV1() {
	return {
		durationMs: SCENE_MOTION_DEMO_DURATION_MS_V1,
		motions: [
			motionBindingV1('motion/sedan-01', 'vehicle', [[-14, 0, 6.5], [-6, 0, 7], [1, 0, 9], [4.6, 0, 14], [4.6, 0, 22]], 1000, 17000),
			motionBindingV1('motion/humanoid-01', 'humanoid', [[-7, 0, 13], [-3, 0, 12], [0, 0, 14.5], [-1, 0, 18]], 3000, 16000)
		],
		camera: [
			{ position: [-16, 11, 30] as [number, number, number], lookAt: [-5, 1, 10] as [number, number, number], fov: 45, t: 0 },
			{ position: [-4, 7, 30] as [number, number, number], lookAt: [-2, 1, 11] as [number, number, number], fov: 45, t: 7000 },
			{ position: [11, 6, 27] as [number, number, number], lookAt: [0, 1, 13] as [number, number, number], fov: 45, t: 13000 },
			{ position: [13, 8, 33] as [number, number, number], lookAt: [1, 1, 17] as [number, number, number], fov: 45, t: 20000 }
		]
	};
}
