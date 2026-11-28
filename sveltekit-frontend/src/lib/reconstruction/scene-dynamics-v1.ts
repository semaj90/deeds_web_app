/**
 * Deterministic scene dynamics for SceneDocumentV1 (pure, renderer-independent).
 *
 * Adds what timeline cues do not cover: a moon/sky cycle, constant-speed spline movers
 * (a car passing), keyframed actors (people running), box trigger zones and
 * destructibles that swap an intact object for a pre-fractured shard object.
 *
 * Every value is a function of (manifest, tMs). Triggers are evaluated on a fixed
 * 60 Hz tick from the scene start, so scrubbing forward, backward or jumping gives the
 * same state and the same ordered event list. This is AUTHORING illustration on the
 * scene-relative clock: it never asserts that an evidenced event happened.
 *
 * Shard motion after a break is not simulated here. A physics engine (for example
 * Rapier) can animate shards from `breakAtMs` with a fixed step; this module only fixes
 * WHEN the swap happens so replay stays exact.
 */
import { z } from 'zod';
import { buildWalkPath, type WalkPath } from '$lib/courtroom/walk-path-v1.js';

// Zod 4 numbers already reject NaN and Infinity.
const finite = z.number();
const vec3 = z.tuple([finite, finite, finite]);
const ms = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const uuid = z.string().uuid();
const localId = z.string().min(1).max(120);

export const SCENE_DYNAMICS_TICK_HZ_V1 = 60;

const moonV1Schema = z.object({
	startAzElDeg: z.tuple([finite, finite.min(-90).max(90)]),
	endAzElDeg: z.tuple([finite, finite.min(-90).max(90)]),
	startMs: ms,
	endMs: ms,
	colorHex: z.string().regex(/^#[0-9a-f]{6}$/i),
	intensity: finite.nonnegative().max(10),
}).strict().refine((moon) => moon.endMs > moon.startMs, { message: 'Moon interval must be positive', path: ['endMs'] });

const splineMoverV1Schema = z.object({
	moverId: localId,
	objectId: uuid,
	pointsMeters: z.array(vec3).min(2).max(256),
	startMs: ms,
	endMs: ms,
}).strict().refine((mover) => mover.endMs > mover.startMs, { message: 'Mover interval must be positive', path: ['endMs'] });

const keyframeActorV1Schema = z.object({
	actorId: localId,
	objectId: uuid,
	clipName: z.string().min(1).max(120),
	keyframes: z.array(z.object({ tMs: ms, positionMeters: vec3, yawRad: finite }).strict()).min(2).max(4_096),
}).strict().superRefine((actor, context) => {
	actor.keyframes.forEach((keyframe, index) => {
		if (index > 0 && keyframe.tMs <= actor.keyframes[index - 1]!.tMs) {
			context.addIssue({ code: 'custom', message: 'Keyframe times must strictly increase', path: ['keyframes', index, 'tMs'] });
		}
	});
});

const triggerV1Schema = z.object({
	triggerId: localId,
	shape: z.literal('box'),
	centerMeters: vec3,
	sizeMeters: z.tuple([finite.positive(), finite.positive(), finite.positive()]),
	watchObjectIds: z.array(uuid).min(1).max(64),
}).strict();

const destructibleV1Schema = z.object({
	destructibleId: localId,
	intactObjectId: uuid,
	shardsObjectId: uuid,
	breakOn: z.discriminatedUnion('kind', [
		z.object({ kind: z.literal('TRIGGER_ENTER'), triggerId: localId }).strict(),
		z.object({ kind: z.literal('AT_TIME'), atMs: ms }).strict(),
	]),
}).strict().refine((item) => item.intactObjectId !== item.shardsObjectId, { message: 'Intact and shard objects must differ', path: ['shardsObjectId'] });

export const sceneDynamicsV1Schema = z.object({
	schema: z.literal('parent-atlas.scene-dynamics.v1'),
	timeBasis: z.literal('SCENE_RELATIVE'),
	visualizationStatus: z.literal('UNREVIEWED_ILLUSTRATION'),
	tickHz: z.literal(SCENE_DYNAMICS_TICK_HZ_V1),
	durationMs: ms.min(1),
	moon: moonV1Schema.nullable(),
	splineMovers: z.array(splineMoverV1Schema).max(256),
	keyframeActors: z.array(keyframeActorV1Schema).max(256),
	triggers: z.array(triggerV1Schema).max(256),
	destructibles: z.array(destructibleV1Schema).max(256),
}).strict().superRefine((dynamics, context) => {
	const driven = new Map<string, string>();
	const claim = (objectId: string, owner: string, path: (string | number)[]) => {
		const previous = driven.get(objectId);
		if (previous) context.addIssue({ code: 'custom', message: `Object is already driven by ${previous}`, path });
		else driven.set(objectId, owner);
	};
	const unique = (ids: string[], label: string, path: string) => {
		const seen = new Set<string>();
		ids.forEach((value, index) => {
			if (seen.has(value)) context.addIssue({ code: 'custom', message: `Duplicate ${label}`, path: [path, index] });
			seen.add(value);
		});
	};
	unique(dynamics.splineMovers.map((m) => m.moverId), 'mover ID', 'splineMovers');
	unique(dynamics.keyframeActors.map((a) => a.actorId), 'actor ID', 'keyframeActors');
	unique(dynamics.triggers.map((t) => t.triggerId), 'trigger ID', 'triggers');
	unique(dynamics.destructibles.map((d) => d.destructibleId), 'destructible ID', 'destructibles');
	dynamics.splineMovers.forEach((m, i) => claim(m.objectId, `mover ${m.moverId}`, ['splineMovers', i, 'objectId']));
	dynamics.keyframeActors.forEach((a, i) => claim(a.objectId, `actor ${a.actorId}`, ['keyframeActors', i, 'objectId']));

	const triggerIds = new Set(dynamics.triggers.map((t) => t.triggerId));
	const visibilityOwners = new Set<string>();
	dynamics.destructibles.forEach((item, index) => {
		if (item.breakOn.kind === 'TRIGGER_ENTER' && !triggerIds.has(item.breakOn.triggerId)) {
			context.addIssue({ code: 'custom', message: 'Destructible names an unknown trigger', path: ['destructibles', index, 'breakOn'] });
		}
		for (const objectId of [item.intactObjectId, item.shardsObjectId]) {
			if (visibilityOwners.has(objectId)) context.addIssue({ code: 'custom', message: 'Object belongs to two destructibles', path: ['destructibles', index] });
			visibilityOwners.add(objectId);
		}
	});
});
export type SceneDynamicsV1 = z.infer<typeof sceneDynamicsV1Schema>;

/** Every object ID the dynamics section references; the manifest must contain each one. */
export function sceneDynamicsObjectRefsV1(dynamics: SceneDynamicsV1): string[] {
	return [...new Set([
		...dynamics.splineMovers.map((m) => m.objectId),
		...dynamics.keyframeActors.map((a) => a.objectId),
		...dynamics.triggers.flatMap((t) => t.watchObjectIds),
		...dynamics.destructibles.flatMap((d) => [d.intactObjectId, d.shardsObjectId]),
	])].sort();
}

export type DynamicTransformV1 = {
	objectId: string;
	positionMeters: [number, number, number];
	yawRad: number;
	/** For keyframed actors: clip name and clip time for mixer.setTime (deterministic review clock). */
	clip: { name: string; timeSeconds: number } | null;
};

export type SceneDynamicsEventV1 = {
	tMs: number;
	kind: 'TRIGGER_ENTER' | 'TRIGGER_EXIT' | 'DESTRUCTIBLE_BREAK';
	id: string;
	objectId: string;
};

export type SceneDynamicsStateV1 = {
	tMs: number;
	moon: { azDeg: number; elDeg: number; directionToMoon: [number, number, number]; colorHex: string; intensity: number } | null;
	transforms: DynamicTransformV1[];
	visibility: { objectId: string; visible: boolean }[];
	/** Events at or before tMs, in replay order. */
	events: SceneDynamicsEventV1[];
};

export type CompiledSceneDynamicsV1 = {
	events: readonly SceneDynamicsEventV1[];
	breakAtMs: ReadonlyMap<string, number | null>;
	evaluateAt(tMs: number): SceneDynamicsStateV1;
};

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));
const round6 = (value: number) => Math.round(value * 1e6) / 1e6;
const EVENT_ORDER: Record<SceneDynamicsEventV1['kind'], number> = { TRIGGER_EXIT: 0, TRIGGER_ENTER: 1, DESTRUCTIBLE_BREAK: 2 };

function lerpAngle(a: number, b: number, f: number) {
	const delta = Math.atan2(Math.sin(b - a), Math.cos(b - a));
	return a + delta * f;
}

/** Validate and precompute paths, the fixed-tick trigger events and break times. */
export function compileSceneDynamicsV1(input: unknown): CompiledSceneDynamicsV1 {
	const dynamics = sceneDynamicsV1Schema.parse(input);
	const paths = new Map<string, WalkPath>(
		dynamics.splineMovers.map((mover) => [mover.moverId, buildWalkPath(mover.pointsMeters.map(([x, y, z]) => ({ x, y, z })))]),
	);

	const transformsAt = (tMs: number): DynamicTransformV1[] => {
		const out: DynamicTransformV1[] = [];
		for (const mover of dynamics.splineMovers) {
			const path = paths.get(mover.moverId)!;
			const u = clamp01((tMs - mover.startMs) / (mover.endMs - mover.startMs));
			const sample = path.at(u * path.length);
			out.push({ objectId: mover.objectId, positionMeters: [round6(sample.x), round6(sample.y), round6(sample.z)], yawRad: round6(sample.heading), clip: null });
		}
		for (const actor of dynamics.keyframeActors) {
			const frames = actor.keyframes;
			const first = frames[0]!;
			const last = frames[frames.length - 1]!;
			const t = Math.min(last.tMs, Math.max(first.tMs, tMs));
			let lo = 0;
			while (lo < frames.length - 2 && frames[lo + 1]!.tMs <= t) lo++;
			const a = frames[lo]!;
			const b = frames[lo + 1]!;
			const f = clamp01((t - a.tMs) / (b.tMs - a.tMs));
			const [ax, ay, az] = a.positionMeters;
			const [bx, by, bz] = b.positionMeters;
			const position: [number, number, number] = [round6(ax + (bx - ax) * f), round6(ay + (by - ay) * f), round6(az + (bz - az) * f)];
			out.push({
				objectId: actor.objectId,
				positionMeters: position,
				yawRad: round6(lerpAngle(a.yawRad, b.yawRad, f)),
				clip: { name: actor.clipName, timeSeconds: round6(Math.max(0, tMs - first.tMs) / 1000) },
			});
		}
		return out.sort((x, y) => x.objectId.localeCompare(y.objectId));
	};

	// Fixed-tick trigger sweep over the whole scene, independent of the query time.
	const events: SceneDynamicsEventV1[] = [];
	const inside = new Map<string, boolean>();
	const tickMs = 1000 / dynamics.tickHz;
	const ticks = Math.ceil(dynamics.durationMs / tickMs);
	for (let k = 0; k <= ticks; k++) {
		const tMs = round6(Math.min(dynamics.durationMs, k * tickMs));
		const positions = new Map(transformsAt(tMs).map((t) => [t.objectId, t.positionMeters]));
		for (const trigger of dynamics.triggers) {
			for (const objectId of trigger.watchObjectIds) {
				const position = positions.get(objectId);
				if (!position) continue; // a static object never enters or leaves
				const [cx, cy, cz] = trigger.centerMeters;
				const [sx, sy, sz] = trigger.sizeMeters;
				const isInside = Math.abs(position[0] - cx) <= sx / 2 && Math.abs(position[1] - cy) <= sy / 2 && Math.abs(position[2] - cz) <= sz / 2;
				const key = `${trigger.triggerId}\u0000${objectId}`;
				const was = inside.get(key) ?? false;
				if (isInside !== was) events.push({ tMs, kind: isInside ? 'TRIGGER_ENTER' : 'TRIGGER_EXIT', id: trigger.triggerId, objectId });
				inside.set(key, isInside);
			}
		}
	}

	const breakAtMs = new Map<string, number | null>();
	for (const item of dynamics.destructibles) {
		const at = item.breakOn.kind === 'AT_TIME'
			? item.breakOn.atMs
			: events.find((e) => e.kind === 'TRIGGER_ENTER' && e.id === (item.breakOn as { triggerId: string }).triggerId)?.tMs ?? null;
		breakAtMs.set(item.destructibleId, at);
		if (at !== null) events.push({ tMs: at, kind: 'DESTRUCTIBLE_BREAK', id: item.destructibleId, objectId: item.intactObjectId });
	}
	events.sort((a, b) => a.tMs - b.tMs || EVENT_ORDER[a.kind] - EVENT_ORDER[b.kind] || a.id.localeCompare(b.id) || a.objectId.localeCompare(b.objectId));
	Object.freeze(events);

	return {
		events,
		breakAtMs,
		evaluateAt(rawTMs: number) {
			if (!Number.isFinite(rawTMs)) throw new Error('SCENE_DYNAMICS_INVALID_TIME');
			const tMs = Math.min(dynamics.durationMs, Math.max(0, rawTMs));
			let moon: SceneDynamicsStateV1['moon'] = null;
			if (dynamics.moon) {
				const m = dynamics.moon;
				const f = clamp01((tMs - m.startMs) / (m.endMs - m.startMs));
				const [az0, el0] = m.startAzElDeg;
				const [az1, el1] = m.endAzElDeg;
				const azDeg = round6(az0 + (az1 - az0) * f);
				const elDeg = round6(el0 + (el1 - el0) * f);
				const az = (azDeg * Math.PI) / 180;
				const el = (elDeg * Math.PI) / 180;
				// Y up; azimuth measured from +Z toward +X.
				moon = { azDeg, elDeg, directionToMoon: [round6(Math.cos(el) * Math.sin(az)), round6(Math.sin(el)), round6(Math.cos(el) * Math.cos(az))], colorHex: m.colorHex, intensity: m.intensity };
			}
			const visibility: SceneDynamicsStateV1['visibility'] = [];
			for (const item of dynamics.destructibles) {
				const at = breakAtMs.get(item.destructibleId) ?? null;
				const broken = at !== null && tMs >= at;
				visibility.push({ objectId: item.intactObjectId, visible: !broken }, { objectId: item.shardsObjectId, visible: broken });
			}
			visibility.sort((a, b) => a.objectId.localeCompare(b.objectId));
			return { tMs, moon, transforms: transformsAt(tMs), visibility, events: events.filter((e) => e.tMs <= tMs) };
		},
	};
}
