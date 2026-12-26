/**
 * Two-mesh cutscene shots built from the cutscene CSV: one actor and one prop per shot, both
 * illustrative placeholders. Positions come from the CSV only. Nothing here is evidence.
 */
import type { ScenePrimitiveKindV1 } from '$lib/splat/scene-primitive-registry-v1.js';
import { placeholderTriangleCountV1 } from '$lib/splat/scene-optimization-registry-v1.js';
import type { CutsceneShotV1 } from './cutscene-csv-v1.js';

type Vec3 = readonly [number, number, number];
export type ShotMeshClassV1 = 'box' | 'prism' | 'capsule' | 'glb' | 'actor-glb';

/** Triangle limits per object class, and totals per shot. Actor models get a higher limit (operator decision 2026-12-25). */
export const SHOT_CLASS_TRIANGLE_BUDGET_V1: Readonly<Record<ShotMeshClassV1, number>> = { box: 12, prism: 24, capsule: 96, glb: 500, 'actor-glb': 1_000 };
export const SHOT_BUDGET_V1 = { maxTriangles: 20_000, maxObjects: 40 } as const;

export type ShotObjectV1 = {
	id: string;
	label: string;
	role: 'actor' | 'prop';
	source: 'placeholder';
	provenance: 'illustrative-placeholder';
	meshClass: ShotMeshClassV1;
	kind: ScenePrimitiveKindV1;
	triangles: number;
	position: Vec3;
};
export type ShotV1 = { id: string; startMs: number; endMs: number; action: string; line: string; camera: ShotCameraV1; objects: ShotObjectV1[]; actorPath?: Vec3[]; cameraPath?: Vec3[] };

/** A moving camera is saved as one pose every 50 ms. The camera track holds 600 poses in all. */
export const SHOT_CAMERA_STEP_MS = 50;
const CAMERA_TRACK_POSES = 600;

/** One fixed camera per shot. */
export type ShotCameraV1 = 'wide' | 'close' | 'side';
export const SHOT_CAMERAS_V1: Readonly<Record<ShotCameraV1, { position: Vec3; lookAt: Vec3; fov: number }>> = {
	wide: { position: [0, 2.6, 7], lookAt: [0, 0.8, 0], fov: 45 },
	close: { position: [1.2, 1.7, 3], lookAt: [0, 1, 0], fov: 38 },
	side: { position: [6, 1.8, 0.5], lookAt: [0, 0.8, 0], fov: 42 }
};

export function buildCutsceneShotsV1(rows: readonly CutsceneShotV1[]): ShotV1[] {
	const poses = rows.reduce((sum, row) => sum + 2 + (row.camera_path?.length ? Math.ceil((row.end_ms - row.start_ms) / SHOT_CAMERA_STEP_MS) : 0), 0);
	if (poses > CAMERA_TRACK_POSES) throw new Error('CUTSCENE_CAMERA_PATHS_TOO_LONG');
	return rows.map((row, index) => {
		const id = `shot-${index + 1}`;
		if (index > 0 && row.start_ms < rows[index - 1]!.end_ms) throw new Error(`CUTSCENE_SHOT_OVERLAP:${id}`);
		if (!Object.hasOwn(SHOT_CAMERAS_V1, row.camera)) throw new Error(`CUTSCENE_SHOT_CAMERA_UNKNOWN:${id}`);
		if (!row.prop) throw new Error(`CUTSCENE_SHOT_PROP_REQUIRED:${id}`);
		const object = (role: 'actor' | 'prop', label: string, position: Vec3 | undefined): ShotObjectV1 => {
			if (!position) throw new Error(`CUTSCENE_SHOT_POSITION_REQUIRED:${id}`);
			const kind = role === 'actor' ? 'hexagon' : 'box';
			return {
				id: `${id}:${role}`, label, role, source: 'placeholder', provenance: 'illustrative-placeholder',
				meshClass: role === 'actor' ? 'prism' : 'box', kind, triangles: placeholderTriangleCountV1(kind, 'retro'), position
			};
		};
		return {
			id, startMs: row.start_ms, endMs: row.end_ms, action: row.action, line: row.line, camera: row.camera as ShotCameraV1,
			objects: [object('actor', row.actor, row.actor_pos), object('prop', row.prop, row.prop_pos)],
			...(row.actor_path?.length ? { actorPath: [row.actor_pos!, ...row.actor_path] } : {}),
			...(row.camera_path?.length ? { cameraPath: [SHOT_CAMERAS_V1[row.camera as ShotCameraV1].position, ...row.camera_path] } : {})
		};
	});
}

/** Where a saved object came from. The box drawn for it is a placeholder either way. */
export type SavedObjectOriginV1 = {
	status: 'observed' | 'source' | 'illustrative';
	evidenceIds: string[];
	observationId: string | null;
	frameTimeUs: number | null;
	calibrated: boolean;
};
type SavedObject = { objectId: string; sourceBindings?: readonly { evidenceId: string }[] };
type AuthoredObject = { objectId: string; sourceBinding?: { evidenceId: string; observationId: string; frameTimeUs?: number; coordinateStatus: string } };

/** An observation link makes it observed, an evidence link alone makes it source, and neither makes it illustrative. */
export function savedObjectOriginV1(object: SavedObject, authored: readonly AuthoredObject[] = []): SavedObjectOriginV1 {
	const link = authored.find(({ objectId }) => objectId === object.objectId)?.sourceBinding;
	const evidenceIds = [...new Set([...(link ? [link.evidenceId] : []), ...(object.sourceBindings ?? []).map(({ evidenceId }) => evidenceId)])];
	return {
		status: link ? 'observed' : evidenceIds.length ? 'source' : 'illustrative',
		evidenceIds, observationId: link?.observationId ?? null, frameTimeUs: link?.frameTimeUs ?? null, calibrated: link?.coordinateStatus === 'CALIBRATED'
	};
}

/** Stand-in boxes for a saved scene's own objects. Only the saved position is used, not its size or rotation. */
export function savedObjectPlaceholdersV1(objects: readonly { objectId: string; name: string; position: Vec3 }[]): ShotObjectV1[] {
	return objects.map(({ objectId, name, position }) => ({
		id: objectId, label: name, role: 'prop', source: 'placeholder', provenance: 'illustrative-placeholder',
		meshClass: 'box', kind: 'box', triangles: placeholderTriangleCountV1('box', 'retro'), position
	}));
}

/** The shot on screen at `timeMs`. A gap keeps the previous shot; the end keeps the last one. */
export function shotIndexAtV1(shots: readonly ShotV1[], timeMs: number): number {
	return Math.max(0, shots.findLastIndex((shot) => shot.startMs <= timeMs));
}

/** An actor within this camera distance, or selected, shows its model; otherwise it stays a prism. */
export const SHOT_ACTOR_DETAIL_DISTANCE_M = 4;
export function shotActorNeedsDetailV1(actor: Pick<ShotObjectV1, 'id' | 'position'>, camera: Vec3, selectedId: string | null): boolean {
	return actor.id === selectedId || Math.hypot(...actor.position.map((v, i) => v - camera[i]!)) <= SHOT_ACTOR_DETAIL_DISTANCE_M;
}

type Budgeted = { id: string; meshClass: ShotMeshClassV1; triangles: number; boxArea?: number; confidence?: number };

/**
 * Reject objects over their class limit, then hide the least important (smallest box, then lowest
 * confidence, then ID) until the shot fits. Objects without a box or confidence, such as scripted
 * ones, count as most important. Every removal is reported.
 */
export function applyShotBudgetV1<T extends Budgeted>(objects: readonly T[]) {
	const overClass = (o: T) => !Number.isInteger(o.triangles) || o.triangles < 1 || o.triangles > SHOT_CLASS_TRIANGLE_BUDGET_V1[o.meshClass];
	const rejected = objects.filter(overClass).map(({ id }) => ({ id, reason: 'CLASS_TRIANGLE_BUDGET' as const }));
	const fits = objects.filter((o) => !overClass(o));
	const byImportance = (a: number | undefined, b: number | undefined) => (a ?? Infinity) === (b ?? Infinity) ? 0 : (a ?? Infinity) - (b ?? Infinity);
	const leastFirst = [...fits].sort((a, b) => byImportance(a.boxArea, b.boxArea) || byImportance(a.confidence, b.confidence) || (a.id < b.id ? -1 : 1));
	let triangles = fits.reduce((sum, o) => sum + o.triangles, 0);
	const hidden: { id: string; reason: 'SHOT_OBJECT_BUDGET' | 'SHOT_TRIANGLE_BUDGET' }[] = [];
	for (const o of leastFirst) {
		const overCount = fits.length - hidden.length > SHOT_BUDGET_V1.maxObjects;
		if (!overCount && triangles <= SHOT_BUDGET_V1.maxTriangles) break;
		hidden.push({ id: o.id, reason: overCount ? 'SHOT_OBJECT_BUDGET' : 'SHOT_TRIANGLE_BUDGET' });
		triangles -= o.triangles;
	}
	const gone = new Set(hidden.map(({ id }) => id));
	return { visible: fits.filter(({ id }) => !gone.has(id)), hidden, rejected, triangles };
}
