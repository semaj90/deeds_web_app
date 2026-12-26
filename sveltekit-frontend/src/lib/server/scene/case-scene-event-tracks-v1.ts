/**
 * CASE-SCENE-E2E-02c-3-multitrack: declarative, deterministic multi-track presentation model.
 *
 * Reuses existing owners: actor/prop effects are validated and interpolated by
 * `scene-action-evaluator-v1`, camera cues by `scene-camera-cue-v1`. This adds tracks, record
 * origins, clock isolation, conflict rules, missing-asset reporting and revision pinning.
 * Items apply only inside their half-open interval on their own clock. Clocks are never aligned.
 * No scripts, no I/O, and no path from a simulation item to a case event.
 */
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { stableStringifySceneDocumentV1 } from '$lib/splat/scene-document-v1.js';
import {
	evaluateDeterministicSceneStateV1,
	validateTimedSceneActionsV1,
	type EvaluatedTargetState,
	type SceneBaselineTargetState,
	type SceneEffect,
	type TimedSceneAction,
	type Vec3
} from '$lib/splat/scene-action-evaluator-v1.js';
import {
	resolveSceneCameraCueV1,
	sceneCameraPresetV1Schema,
	sceneCameraTrackV1Schema,
	type SceneCameraPoseV1,
	type SceneCameraPresetV1
} from '$lib/reconstruction/scene-camera-cue-v1.js';

export const CASE_SCENE_EVENT_TRACKS_SCHEMA_V1 = 'atlas.case-scene-event-tracks.v1' as const;
export const CASE_SCENE_MAX_CONCURRENT_AUDIO_V1 = 4;
export const CASE_SCENE_MAX_CONCURRENT_DIALOGUE_V1 = 4;

/** Highest precedence first. A lower origin never suppresses a higher one. */
const ORIGINS = ['case_event', 'reviewer_authored', 'goap_simulation'] as const;
export type CaseSceneTrackOriginV1 = (typeof ORIGINS)[number];

const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/);
const vec3 = z.tuple([z.number().finite(), z.number().finite(), z.number().finite()]) as unknown as z.ZodType<Vec3>;

const citation = z.object({
	evidenceId: z.string().uuid(),
	sourceRevision: z.string().regex(/^sha256:[a-f0-9]{64}$/),
	referenceId: z.string().min(1).max(200)
}).strict();

const common = {
	itemId: id,
	clockId: z.string().min(1).max(128),
	startMs: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
	endMs: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
	/** Required for case_event items only. */
	caseEventId: id.nullable().default(null),
	/** Required for reviewer_authored items only. */
	authorId: z.number().int().positive().nullable().default(null),
	/** Required for goap_simulation items only. */
	simulationRunId: id.nullable().default(null),
	citations: z.array(citation).max(32).default([])
};

const targetId = id;
const move = z.object({ type: z.literal('move_to'), targetId, from: vec3, to: vec3 }).strict();

const actorMotionItem = z.object({
	...common,
	effect: z.discriminatedUnion('type', [
		move,
		z.object({ type: z.literal('play_clip'), targetId, clipId: id }).strict()
	])
}).strict();

const propItem = z.object({
	...common,
	effect: z.discriminatedUnion('type', [
		move,
		z.object({ type: z.literal('set_visibility'), targetId, visible: z.boolean() }).strict(),
		z.object({ type: z.literal('rotate_hinge'), targetId, fromRad: z.number().finite(), toRad: z.number().finite() }).strict(),
		z.object({ type: z.literal('set_light'), targetId, intensity: z.number().finite().min(0).max(10) }).strict(),
		z.object({ type: z.literal('set_material'), targetId, materialStateId: id }).strict()
	])
}).strict();

const cameraItem = z.object({
	...common,
	cameraPreset: sceneCameraPresetV1Schema.optional(),
	cameraTrack: sceneCameraTrackV1Schema.optional()
}).strict().refine((item) => Boolean(item.cameraPreset) !== Boolean(item.cameraTrack), 'Camera item needs exactly one of preset or track');

const audioItem = z.object({ ...common, effectKind: z.enum(['audio', 'visual_effect']), assetId: id }).strict();

const dialogueItem = z.object({
	...common,
	speakerActorId: id.nullable(),
	text: z.string().min(1).max(2_000)
}).strict();

const trackBase = { trackId: id, origin: z.enum(ORIGINS) };
const trackSchema = z.discriminatedUnion('kind', [
	z.object({ ...trackBase, kind: z.literal('actor_motion'), items: z.array(actorMotionItem).max(2_000) }).strict(),
	z.object({ ...trackBase, kind: z.literal('prop_environment'), items: z.array(propItem).max(2_000) }).strict(),
	z.object({ ...trackBase, kind: z.literal('camera'), items: z.array(cameraItem).max(2_000) }).strict(),
	z.object({ ...trackBase, kind: z.literal('effects_audio'), items: z.array(audioItem).max(2_000) }).strict(),
	z.object({ ...trackBase, kind: z.literal('cited_dialogue'), items: z.array(dialogueItem).max(2_000) }).strict()
]);

const baselineTarget = z.object({
	targetId,
	capability: z.enum(['actor', 'door', 'light', 'prop', 'static']),
	visible: z.boolean(),
	position: vec3,
	hingeRad: z.number().finite(),
	lightIntensity: z.number().finite().min(0),
	materialStateId: id
}).strict();

export const CaseSceneEventTracksV1Schema = z.object({
	schema: z.literal(CASE_SCENE_EVENT_TRACKS_SCHEMA_V1),
	sceneId: z.string().uuid(),
	sceneRevision: z.number().int().positive(),
	targets: z.array(baselineTarget).max(2_000),
	tracks: z.array(trackSchema).max(64)
}).strict().superRefine((doc, ctx) => {
	const issue = (message: string) => ctx.addIssue({ code: 'custom', message });
	const targets = new Map(doc.targets.map((target) => [target.targetId, target]));
	if (targets.size !== doc.targets.length) issue('DUPLICATE_TARGET');
	if (new Set(doc.tracks.map((track) => track.trackId)).size !== doc.tracks.length) issue('DUPLICATE_TRACK');
	const itemIds = new Set<string>();
	for (const track of doc.tracks) {
		for (const item of track.items) {
			const at = `${track.trackId}/${item.itemId}`;
			if (itemIds.has(item.itemId)) issue(`DUPLICATE_ITEM:${at}`);
			itemIds.add(item.itemId);
			if (item.endMs <= item.startMs) issue(`INVALID_INTERVAL:${at}`);
			if ((item.caseEventId !== null) !== (track.origin === 'case_event')) issue(`ORIGIN_CASE_EVENT_MISMATCH:${at}`);
			if ((item.authorId !== null) !== (track.origin === 'reviewer_authored')) issue(`ORIGIN_AUTHOR_MISMATCH:${at}`);
			if ((item.simulationRunId !== null) !== (track.origin === 'goap_simulation')) issue(`ORIGIN_SIMULATION_MISMATCH:${at}`);
			if (track.origin === 'case_event' && !item.citations.length) issue(`CASE_EVENT_REQUIRES_CITATION:${at}`);
			if (track.origin === 'goap_simulation' && item.citations.length) issue(`SIMULATION_CANNOT_CITE_EVIDENCE:${at}`);
		}
		if (track.kind === 'cited_dialogue') {
			for (const item of track.items) {
				if (!item.citations.length) issue(`DIALOGUE_REQUIRES_CITATION:${item.itemId}`);
				if (item.speakerActorId !== null && targets.get(item.speakerActorId)?.capability !== 'actor') issue(`DIALOGUE_UNKNOWN_ACTOR:${item.itemId}`);
			}
		}
		if (track.kind === 'actor_motion') {
			for (const item of track.items) {
				if (targets.get(item.effect.targetId)?.capability !== 'actor') issue(`MOTION_TARGET_NOT_ACTOR:${item.itemId}`);
			}
		}
		if (track.kind === 'actor_motion' || track.kind === 'prop_environment') {
			const actions = track.items.map((item) => toAction(doc.sceneId, item, item.effect));
			for (const error of validateTimedSceneActionsV1(doc.targets as unknown as Parameters<typeof validateTimedSceneActionsV1>[0], actions)) issue(`${error.reason}:${error.actionId}`);
		}
	}
});

export type CaseSceneEventTracksV1 = z.infer<typeof CaseSceneEventTracksV1Schema>;
export type CaseSceneEventTracksInputV1 = z.input<typeof CaseSceneEventTracksV1Schema>;
export type CompiledCaseSceneEventTracksV1 = CaseSceneEventTracksV1 & { canonicalAuthority: false; contentSha256: string };

function toAction(
	sceneId: string,
	item: { itemId: string; clockId: string; startMs: number; endMs: number },
	effect: SceneEffect
): TimedSceneAction {
	// `origin` here only drives the evaluator's math; record origins are kept on the tracks.
	return { id: item.itemId, sceneRevisionId: sceneId, sourceId: item.clockId, startMs: item.startMs, endMs: item.endMs, effect, origin: 'reviewed_event' };
}

const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function hashTracks(doc: CaseSceneEventTracksV1): string {
	return `sha256:${createHash('sha256').update(stableStringifySceneDocumentV1(doc)).digest('hex')}`;
}

/** Validate and canonically order a track document; input order never changes the hash. */
export function compileCaseSceneEventTracksV1(input: CaseSceneEventTracksInputV1): CompiledCaseSceneEventTracksV1 {
	const parsed = CaseSceneEventTracksV1Schema.parse(input);
	const doc: CaseSceneEventTracksV1 = {
		...parsed,
		targets: [...parsed.targets].sort((a, b) => compareText(a.targetId, b.targetId)),
		tracks: [...parsed.tracks]
			.sort((a, b) => compareText(a.trackId, b.trackId))
			.map((track) => ({
				...track,
				items: [...track.items].sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs || compareText(a.itemId, b.itemId))
			}) as CaseSceneEventTracksV1['tracks'][number])
	};
	return { ...doc, canonicalAuthority: false, contentSha256: hashTracks(doc) };
}

export interface CaseSceneTrackFrameV1 {
	clockId: string;
	timeMs: number;
	targets: Omit<EvaluatedTargetState, 'originsPresent'>[];
	camera: { preset: SceneCameraPresetV1 | null; pose: SceneCameraPoseV1 | null; conflict: boolean };
	effects: { itemId: string; effectKind: 'audio' | 'visual_effect'; assetId: string; localTimeMs: number }[];
	dialogue: { itemId: string; speakerActorId: string | null; text: string; citations: z.infer<typeof citation>[] }[];
	activeItems: { itemId: string; trackId: string; origin: CaseSceneTrackOriginV1 }[];
	conflictItemIds: string[];
	/** Active but hidden by a higher origin on the same channel. */
	overriddenItemIds: string[];
	missingAssetItemIds: string[];
	droppedOverBudgetItemIds: string[];
}

export interface CaseSceneSeekOptionsV1 {
	current: { sceneId: string; sceneRevision: number };
	/** Simulation tracks are hidden unless requested. */
	includeSimulation?: boolean;
	/** Clip, audio and effect asset IDs that are actually loadable. */
	availableAssetIds?: ReadonlySet<string>;
	signal?: AbortSignal;
}

/** Random-access S(t) for one clock lane. The result depends only on the arguments, not on seek history. */
export function evaluateCaseSceneEventTracksAtV1(
	compiled: CompiledCaseSceneEventTracksV1,
	clockId: string,
	timeMs: number,
	options: CaseSceneSeekOptionsV1
): CaseSceneTrackFrameV1 {
	if (options.signal?.aborted) throw new Error('CASE_SCENE_SEEK_CANCELLED');
	if (options.current.sceneId !== compiled.sceneId || options.current.sceneRevision !== compiled.sceneRevision) {
		throw new Error('CASE_SCENE_TRACKS_STALE_REVISION');
	}
	const { canonicalAuthority: _authority, contentSha256, ...doc } = compiled;
	if (hashTracks(doc) !== contentSha256) throw new Error('CASE_SCENE_TRACKS_HASH_MISMATCH');
	if (!clockId || !Number.isSafeInteger(timeMs) || timeMs < 0) throw new RangeError('CASE_SCENE_TRACKS_CLOCK_INVALID');

	const assets = options.availableAssetIds ?? new Set<string>();
	const activeItems: CaseSceneTrackFrameV1['activeItems'] = [];
	const conflicts = new Set<string>();
	const overridden = new Set<string>();
	const missing = new Set<string>();
	const dropped = new Set<string>();

	type Channelled = { rank: number; action: TimedSceneAction };
	const channels = new Map<string, Channelled[]>();
	const cameras: { rank: number; itemId: string; startMs: number; endMs: number; cameraPreset?: SceneCameraPresetV1; cameraTrack?: z.infer<typeof sceneCameraTrackV1Schema> }[] = [];
	const effects: (CaseSceneTrackFrameV1['effects'][number] & { rank: number })[] = [];
	const dialogue: (CaseSceneTrackFrameV1['dialogue'][number] & { rank: number })[] = [];

	for (const track of doc.tracks) {
		if (track.origin === 'goap_simulation' && !options.includeSimulation) continue;
		const rank = ORIGINS.indexOf(track.origin);
		const isActive = (item: { clockId: string; startMs: number; endMs: number }) =>
			item.clockId === clockId && timeMs >= item.startMs && timeMs < item.endMs;
		for (const item of track.items) if (isActive(item)) activeItems.push({ itemId: item.itemId, trackId: track.trackId, origin: track.origin });

		if (track.kind === 'actor_motion' || track.kind === 'prop_environment') {
			for (const item of track.items.filter(isActive)) {
				const effect = item.effect as SceneEffect;
				if (effect.type === 'play_clip' && !assets.has(effect.clipId)) {
					missing.add(item.itemId);
					continue;
				}
				const key = `${effect.targetId}\u0000${effect.type}`;
				channels.set(key, [...(channels.get(key) ?? []), { rank, action: toAction(doc.sceneId, item, effect) }]);
			}
		} else if (track.kind === 'camera') {
			for (const item of track.items.filter(isActive)) cameras.push({ rank, itemId: item.itemId, startMs: item.startMs, endMs: item.endMs, cameraPreset: item.cameraPreset, cameraTrack: item.cameraTrack });
		} else if (track.kind === 'effects_audio') {
			for (const item of track.items.filter(isActive)) {
				if (!assets.has(item.assetId)) missing.add(item.itemId);
				else effects.push({ rank, itemId: item.itemId, effectKind: item.effectKind, assetId: item.assetId, localTimeMs: timeMs - item.startMs });
			}
		} else {
			for (const item of track.items.filter(isActive)) dialogue.push({ rank, itemId: item.itemId, speakerActorId: item.speakerActorId, text: item.text, citations: item.citations });
		}
	}

	// Keep the highest origin per channel; two items of that origin leave the channel at baseline.
	const applied: TimedSceneAction[] = [];
	for (const entries of channels.values()) {
		const best = Math.min(...entries.map((entry) => entry.rank));
		const top = entries.filter((entry) => entry.rank === best);
		for (const entry of entries) if (entry.rank !== best) overridden.add(entry.action.id);
		if (top.length > 1) for (const entry of top) conflicts.add(entry.action.id);
		else applied.push(top[0]!.action);
	}
	const targets = evaluateDeterministicSceneStateV1(doc.targets as SceneBaselineTargetState[], applied, clockId, timeMs)
		.map(({ originsPresent: _origins, ...state }) => ({
			...state,
			conflictActionIds: [...conflicts].filter((itemId) =>
				[...channels.entries()].some(([key, entries]) => key.startsWith(`${state.targetId}\u0000`) && entries.some((entry) => entry.action.id === itemId))
			).sort()
		}));

	let camera: CaseSceneTrackFrameV1['camera'] = { preset: null, pose: null, conflict: false };
	if (cameras.length) {
		const best = Math.min(...cameras.map((entry) => entry.rank));
		const top = cameras.filter((entry) => entry.rank === best);
		for (const entry of cameras) if (entry.rank !== best) overridden.add(entry.itemId);
		const resolved = resolveSceneCameraCueV1(top, timeMs);
		if (resolved.conflict) for (const entry of top) conflicts.add(entry.itemId);
		camera = { preset: resolved.preset, pose: resolved.pose ?? null, conflict: resolved.conflict };
	}

	const byPriority = (a: { rank: number; itemId: string }, b: { rank: number; itemId: string }) => a.rank - b.rank || compareText(a.itemId, b.itemId);
	effects.sort(byPriority);
	dialogue.sort(byPriority);
	for (const entry of effects.slice(CASE_SCENE_MAX_CONCURRENT_AUDIO_V1)) dropped.add(entry.itemId);
	for (const entry of dialogue.slice(CASE_SCENE_MAX_CONCURRENT_DIALOGUE_V1)) dropped.add(entry.itemId);
	// Overlapping lines from one speaker are both shown (they are quotations) but flagged.
	for (const line of dialogue) {
		if (line.speakerActorId !== null && dialogue.some((other) => other !== line && other.speakerActorId === line.speakerActorId)) conflicts.add(line.itemId);
	}

	return {
		clockId,
		timeMs,
		targets,
		camera,
		effects: effects.slice(0, CASE_SCENE_MAX_CONCURRENT_AUDIO_V1).map(({ rank: _rank, ...entry }) => entry),
		dialogue: dialogue.slice(0, CASE_SCENE_MAX_CONCURRENT_DIALOGUE_V1).map(({ rank: _rank, ...entry }) => entry),
		activeItems: activeItems.sort((a, b) => compareText(a.itemId, b.itemId)),
		conflictItemIds: [...conflicts].sort(),
		overriddenItemIds: [...overridden].sort(),
		missingAssetItemIds: [...missing].sort(),
		droppedOverBudgetItemIds: [...dropped].sort()
	};
}
