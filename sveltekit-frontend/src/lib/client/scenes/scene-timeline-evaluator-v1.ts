/**
 * Deterministic Timeline Evaluator for `SceneLayoutManifestV1` (v1).
 *
 * Pure TypeScript math (zero DOM/WebGL side effects) so SSR, Three.js WebGPU/TSL,
 * and Rapier Wasm fixed-timestep replay evaluate identical frames at any `t_ms`.
 */
import type { SceneLayoutManifestV1 } from '../../server/atlas/scenes/scene-layout-seaweedfs-v1.js';

export type Vec3 = [number, number, number];

export interface MoonFrameStateV1 {
	azimuthDeg: number;
	elevationDeg: number;
	direction: Vec3;
	color: string;
	intensity: number;
}

export interface SplineFrameStateV1 {
	id: string;
	u: number;
	active: boolean;
	position: Vec3;
	tangent: Vec3;
	headlights: boolean;
}

export interface ActorFrameStateV1 {
	id: string;
	position: Vec3;
	yawRad: number;
	clipTimeSec: number;
	sourceFrame?: string;
}

export interface DestructibleFrameStateV1 {
	id: string;
	state: 'intact' | 'shattered';
	assetKey: string;
	tBreakMs: number | null;
}

function clamp01(v: number): number {
	return v < 0 ? 0 : v > 1 ? 1 : v;
}

function lerp(a: number, b: number, t: number): number {
	return a + (b - a) * t;
}

function toVec3(v: readonly unknown[]): Vec3 {
	return [Number(v[0] ?? 0), Number(v[1] ?? 0), Number(v[2] ?? 0)];
}

function lerpVec3(a: readonly unknown[], b: readonly unknown[], t: number): Vec3 {
	const va = toVec3(a);
	const vb = toVec3(b);
	return [lerp(va[0], vb[0], t), lerp(va[1], vb[1], t), lerp(va[2], vb[2], t)];
}

export function evaluateMoonStateV1(
	moon: NonNullable<NonNullable<SceneLayoutManifestV1['environment']>['moon']>,
	tMs: number,
): MoonFrameStateV1 {
	const u = clamp01(tMs / Math.max(1, moon.duration_ms));
	const az = lerp(moon.start_az_el[0], moon.end_az_el[0], u);
	const el = lerp(moon.start_az_el[1], moon.end_az_el[1], u);
	const azRad = (az * Math.PI) / 180;
	const elRad = (el * Math.PI) / 180;
	const cosEl = Math.cos(elRad);
	return {
		azimuthDeg: az,
		elevationDeg: el,
		direction: [cosEl * Math.sin(azRad), Math.sin(elRad), cosEl * Math.cos(azRad)],
		color: moon.color,
		intensity: moon.intensity,
	};
}

export function evaluateSplineMotionV1(
	spline: NonNullable<SceneLayoutManifestV1['splines']>[number],
	tMs: number,
): SplineFrameStateV1 {
	const span = Math.max(1, spline.t_end_ms - spline.t_start_ms);
	const u = clamp01((tMs - spline.t_start_ms) / span);
	const active = tMs >= spline.t_start_ms && tMs <= spline.t_end_ms;
	const pts = spline.points;
	const segCount = pts.length - 1;
	const scaled = u * segCount;
	const idx = Math.min(segCount - 1, Math.floor(scaled));
	const localT = scaled - idx;
	const p0 = toVec3(pts[idx]);
	const p1 = toVec3(pts[idx + 1]);
	const position = lerpVec3(p0, p1, localT);
	const dx = p1[0] - p0[0];
	const dy = p1[1] - p0[1];
	const dz = p1[2] - p0[2];
	const len = Math.hypot(dx, dy, dz) || 1;
	return {
		id: spline.id,
		u,
		active,
		position,
		tangent: [dx / len, dy / len, dz / len],
		headlights: spline.headlights && active,
	};
}

export function evaluateVideoTracksAtTimeV1(
	tracks: SceneLayoutManifestV1['video_tracks'],
	tMs: number,
): ActorFrameStateV1[] {
	const byActor = new Map<string, typeof tracks>();
	for (const tr of tracks) {
		const list = byActor.get(tr.actor_id) ?? [];
		list.push(tr);
		byActor.set(tr.actor_id, list);
	}
	const result: ActorFrameStateV1[] = [];
	for (const [actorId, list] of byActor.entries()) {
		const sorted = [...list].sort((a, b) => a.t_ms - b.t_ms);
		if (tMs <= sorted[0].t_ms) {
			result.push({
				id: actorId,
				position: toVec3(sorted[0].pos),
				yawRad: sorted[0].yaw_rad,
				clipTimeSec: Math.max(0, tMs / 1000),
				sourceFrame: sorted[0].source_frame,
			});
			continue;
		}
		const last = sorted[sorted.length - 1];
		if (tMs >= last.t_ms) {
			result.push({
				id: actorId,
				position: toVec3(last.pos),
				yawRad: last.yaw_rad,
				clipTimeSec: Math.max(0, tMs / 1000),
				sourceFrame: last.source_frame,
			});
			continue;
		}
		for (let i = 0; i < sorted.length - 1; i++) {
			const a = sorted[i];
			const b = sorted[i + 1];
			if (tMs >= a.t_ms && tMs <= b.t_ms) {
				const u = clamp01((tMs - a.t_ms) / Math.max(1, b.t_ms - a.t_ms));
				result.push({
					id: actorId,
					position: lerpVec3(a.pos, b.pos, u),
					yawRad: lerp(a.yaw_rad, b.yaw_rad, u),
					clipTimeSec: tMs / 1000,
					sourceFrame: u < 0.5 ? a.source_frame : b.source_frame,
				});
				break;
			}
		}
	}
	return result;
}

export function evaluateDestructiblesAtTimeV1(
	destructibles: NonNullable<SceneLayoutManifestV1['destructibles']>,
	tMs: number,
): DestructibleFrameStateV1[] {
	return destructibles.map((d) => {
		const shattered = typeof d.t_break_ms === 'number' && tMs >= d.t_break_ms;
		return {
			id: d.id,
			state: shattered ? 'shattered' : 'intact',
			assetKey: shattered ? d.shards_key : d.intact_key,
			tBreakMs: d.t_break_ms ?? null,
		};
	});
}
