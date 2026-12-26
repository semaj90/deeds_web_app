/**
 * MAP-05: time-indexed scene observations.
 *
 * Joins existing owners; it does not add a second one:
 *  - frame observations come from SceneObservationManifestV1,
 *  - reviewed event intervals and event-to-object cues come from SceneDocumentV1,
 *  - observation-to-object links are explicit reviewer input, never inferred.
 *
 * Every lane is one evidence source on one media clock. Clocks are never aligned.
 * Observations exist only at their exact frame time: nothing is interpolated or held,
 * so the result asserts no identity, causality, motion or trajectory.
 * Pure module: no I/O, database or renderer.
 */
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { SceneObservationManifestSchemaV1 } from '$lib/server/reconstruction/scene-observation-manifest-v1.js';
import {
	sceneDocumentObjectV1Schema,
	sceneTimelineCueV1Schema,
	sceneVideoEventBindingV1Schema,
	stableStringifySceneDocumentV1
} from '$lib/splat/scene-document-v1.js';

export const SCENE_OBSERVATION_TIMELINE_SCHEMA_V1 = 'atlas.scene-observation-timeline.v1' as const;

const revision = z.string().regex(/^sha256:[a-f0-9]{64}$/);
const analysisRevision = z.string().min(1).max(256);

const sceneSliceSchema = z.object({
	sceneId: z.string().uuid(),
	caseId: z.string().uuid(),
	revision: z.number().int().positive(),
	objects: z.array(sceneDocumentObjectV1Schema).max(10_000),
	videoEventBindings: z.array(sceneVideoEventBindingV1Schema).max(1_000).default([]),
	sceneTimelineCues: z.array(sceneTimelineCueV1Schema).max(1_000).default([])
});

const currentSourceSchema = z.object({
	evidenceId: z.string().uuid(),
	sourceRevision: revision,
	analysisRevision,
	calibrationTransformRevision: z.string().min(1).max(256).nullable()
}).strict();

const inputSchema = z.object({
	/** Pick these fields from the current authorized SceneDocumentV1 revision. */
	scene: sceneSliceSchema,
	sources: z.array(currentSourceSchema.extend({ clockId: z.string().min(1).max(128) })).min(1).max(16),
	manifests: z.array(SceneObservationManifestSchemaV1).max(16),
	objectBindings: z.array(z.object({
		observationId: revision,
		objectId: z.string().uuid(),
		reviewedBy: z.number().int().positive()
	}).strict()).max(20_000)
}).strict();

export type SceneObservationTimelineInputV1 = z.input<typeof inputSchema>;

export interface TimelineObservationV1 {
	observationId: string;
	timeMs: number;
	frameIndex: number;
	kind: 'detector_box' | 'segmentation_mask' | 'relative_depth_surface';
	label: string;
	confidence: number;
	modelRevision: string;
	bbox: [number, number, number, number];
	artifactUri: string;
	coordinateSpace: 'source_pixel' | 'camera_2_5d_relative' | 'calibrated_ground_plane' | 'world_shared';
	reviewStatus: 'unreviewed' | 'accepted' | 'disputed' | 'unclassified';
	objectId: string | null;
	boundBy: number | null;
}

export interface TimelineEventIntervalV1 {
	eventId: string;
	/** Half-open: startMs <= t < endMs. */
	startMs: number;
	endMs: number;
	uncertaintyMs: number;
	/** Objects named by evidence cues for this exact event and revision. */
	objectIds: string[];
}

export interface TimelineLaneV1 {
	evidenceId: string;
	sourceRevision: string;
	analysisRevision: string;
	calibrationTransformRevision: string | null;
	clockId: string;
	timeBasis: 'MEDIA_ELAPSED';
	observations: TimelineObservationV1[];
	events: TimelineEventIntervalV1[];
}

export interface SceneObservationTimelineV1 {
	schema: typeof SCENE_OBSERVATION_TIMELINE_SCHEMA_V1;
	canonicalAuthority: false;
	sceneId: string;
	caseId: string;
	sceneRevision: number;
	lanes: TimelineLaneV1[];
	/** Events listed but not placed on a lane. Times are on the event's own clock, not the lane's. */
	excludedEvents: {
		eventId: string;
		evidenceId: string;
		reason: 'NO_SOURCE_CLOCK' | 'CLOCK_NOT_COMPARABLE';
		startMs: number;
		endMs: number;
		timeBasis: 'SOURCE_WALL_CLOCK' | 'MEDIA_ELAPSED' | 'SCENE_RELATIVE' | null;
		clockId: string | null;
	}[];
	timelineSha256: string;
}

const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function hashTimeline(body: Omit<SceneObservationTimelineV1, 'timelineSha256'>): string {
	return `sha256:${createHash('sha256').update(stableStringifySceneDocumentV1(body)).digest('hex')}`;
}

export function compileSceneObservationTimelineV1(input: SceneObservationTimelineInputV1): SceneObservationTimelineV1 {
	const { scene, sources, manifests, objectBindings } = inputSchema.parse(input);
	const sourceById = new Map(sources.map((source) => [source.evidenceId, source]));
	if (sourceById.size !== sources.length) throw new Error('TIMELINE_DUPLICATE_SOURCE');
	const objectById = new Map(scene.objects.map((object) => [object.objectId, object]));
	if (objectById.size !== scene.objects.length) throw new Error('TIMELINE_DUPLICATE_OBJECT');
	const bindingById = new Map(objectBindings.map((binding) => [binding.observationId, binding]));
	if (bindingById.size !== objectBindings.length) throw new Error('TIMELINE_DUPLICATE_OBJECT_BINDING');

	const lanes = new Map<string, TimelineLaneV1>(sources.map((source) => [source.evidenceId, {
		evidenceId: source.evidenceId,
		sourceRevision: source.sourceRevision,
		analysisRevision: source.analysisRevision,
		calibrationTransformRevision: source.calibrationTransformRevision,
		clockId: source.clockId,
		timeBasis: 'MEDIA_ELAPSED',
		observations: [],
		events: []
	}]));

	const seenManifests = new Set<string>();
	const seenObservations = new Set<string>();
	let observationCount = 0;
	for (const manifest of manifests) {
		const lane = lanes.get(manifest.evidenceId);
		if (!lane) throw new Error('TIMELINE_MANIFEST_SOURCE_NOT_DECLARED');
		if (seenManifests.has(manifest.evidenceId)) throw new Error('TIMELINE_DUPLICATE_MANIFEST');
		seenManifests.add(manifest.evidenceId);
		if (manifest.caseId !== scene.caseId) throw new Error('TIMELINE_CASE_MISMATCH');
		if (manifest.sourceRevision !== lane.sourceRevision || manifest.sourceRevision !== `sha256:${manifest.sourceSha256}`) {
			throw new Error('TIMELINE_SOURCE_REVISION_MISMATCH');
		}
		if (manifest.analysisRevision !== lane.analysisRevision) throw new Error('TIMELINE_ANALYSIS_REVISION_MISMATCH');
		if (manifest.calibrationTransformRevision !== lane.calibrationTransformRevision) {
			throw new Error('TIMELINE_CALIBRATION_REVISION_MISMATCH');
		}
		observationCount += manifest.objectsAndRegions.length;
		if (observationCount > 20_000) throw new RangeError('TIMELINE_OBSERVATION_BUDGET_EXCEEDED');

		for (const observation of manifest.objectsAndRegions) {
			if (seenObservations.has(observation.observationId)) throw new Error('TIMELINE_DUPLICATE_OBSERVATION');
			seenObservations.add(observation.observationId);
			if ((observation.coordinateSpace === 'calibrated_ground_plane' || observation.coordinateSpace === 'world_shared') &&
				!lane.calibrationTransformRevision) {
				throw new Error('TIMELINE_CALIBRATION_REQUIRED');
			}
			const binding = bindingById.get(observation.observationId);
			if (binding) {
				if (observation.reviewStatus === 'disputed') throw new Error('TIMELINE_DISPUTED_OBSERVATION_BOUND');
				const object = objectById.get(binding.objectId);
				if (!object) throw new Error('TIMELINE_UNKNOWN_OBJECT');
				if (!object.sourceBindings?.some((source) => source.evidenceId === lane.evidenceId && source.sourceRevision === lane.sourceRevision)) {
					throw new Error('TIMELINE_OBJECT_NOT_BOUND_TO_SOURCE_REVISION');
				}
			}
			lane.observations.push({
				observationId: observation.observationId,
				timeMs: observation.timestampMs,
				frameIndex: observation.frameIndex,
				kind: observation.kind,
				label: observation.label,
				confidence: observation.confidence,
				modelRevision: observation.modelRevision,
				bbox: [...observation.bbox] as [number, number, number, number],
				artifactUri: observation.artifactUri,
				coordinateSpace: observation.coordinateSpace,
				reviewStatus: observation.reviewStatus,
				objectId: binding?.objectId ?? null,
				boundBy: binding?.reviewedBy ?? null
			});
		}
	}
	for (const observationId of bindingById.keys()) {
		if (!seenObservations.has(observationId)) throw new Error('TIMELINE_BINDING_WITHOUT_OBSERVATION');
	}

	const excludedEvents: SceneObservationTimelineV1['excludedEvents'] = [];
	const seenEvents = new Set<string>();
	for (const event of scene.videoEventBindings) {
		if (seenEvents.has(event.eventId)) throw new Error('TIMELINE_DUPLICATE_EVENT');
		seenEvents.add(event.eventId);
		const lane = lanes.get(event.evidenceId);
		if (!lane) throw new Error('TIMELINE_EVENT_SOURCE_NOT_DECLARED');
		if (event.sourceRevision !== lane.sourceRevision) throw new Error('TIMELINE_SOURCE_REVISION_MISMATCH');
		if (event.analysisRevision !== lane.analysisRevision) throw new Error('TIMELINE_ANALYSIS_REVISION_MISMATCH');
		const clock = event.sourceClock;
		if (!clock || clock.timeBasis !== 'MEDIA_ELAPSED' || clock.clockId !== lane.clockId) {
			excludedEvents.push({
				eventId: event.eventId,
				evidenceId: event.evidenceId,
				reason: clock ? 'CLOCK_NOT_COMPARABLE' : 'NO_SOURCE_CLOCK',
				startMs: event.startMs,
				endMs: event.endMs,
				timeBasis: clock?.timeBasis ?? null,
				clockId: clock?.clockId ?? null
			});
			continue;
		}
		const objectIds = new Set<string>();
		for (const cue of scene.sceneTimelineCues) {
			if (cue.eventId !== event.eventId || cue.source.kind !== 'EVIDENCE') continue;
			if (cue.source.evidenceId !== event.evidenceId || cue.source.sourceRevision !== event.sourceRevision ||
				cue.source.analysisRevision !== event.analysisRevision || cue.clockId !== clock.clockId ||
				cue.timeBasis !== clock.timeBasis || cue.startMs < event.startMs || cue.endMs > event.endMs) {
				throw new Error('TIMELINE_CUE_EVENT_MISMATCH');
			}
			for (const target of cue.targets) {
				if (!objectById.has(target.objectId)) throw new Error('TIMELINE_UNKNOWN_OBJECT');
				objectIds.add(target.objectId);
			}
		}
		lane.events.push({
			eventId: event.eventId,
			startMs: event.startMs,
			endMs: event.endMs,
			uncertaintyMs: clock.uncertaintyMs,
			objectIds: [...objectIds].sort(compareText)
		});
	}

	for (const lane of lanes.values()) {
		lane.observations.sort((a, b) => a.timeMs - b.timeMs || a.frameIndex - b.frameIndex || compareText(a.observationId, b.observationId));
		lane.events.sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs || compareText(a.eventId, b.eventId));
	}
	const body: Omit<SceneObservationTimelineV1, 'timelineSha256'> = {
		schema: SCENE_OBSERVATION_TIMELINE_SCHEMA_V1,
		canonicalAuthority: false,
		sceneId: scene.sceneId,
		caseId: scene.caseId,
		sceneRevision: scene.revision,
		lanes: [...lanes.values()].sort((a, b) => compareText(a.evidenceId, b.evidenceId)),
		excludedEvents: excludedEvents.sort((a, b) => compareText(a.eventId, b.eventId))
	};
	return { ...body, timelineSha256: hashTimeline(body) };
}

export type SceneTimelineCurrentStateV1 = {
	sceneId: string;
	sceneRevision: number;
	sources: readonly z.input<typeof currentSourceSchema>[];
};

/**
 * Invalidation rule: a changed or missing scene, source, analysis or calibration revision
 * makes the whole timeline stale. The caller must then recompile it and dispose and rebuild
 * any SpatialBvhManagerV1 built for the old scene revision. Manifest review edits that keep
 * the same revisions are not detected here; recompile after a review save.
 */
export function findSceneTimelineStalenessV1(timeline: SceneObservationTimelineV1, current: SceneTimelineCurrentStateV1): string[] {
	const reasons: string[] = [];
	if (current.sceneId !== timeline.sceneId) reasons.push('SCENE_ID_CHANGED');
	if (current.sceneRevision !== timeline.sceneRevision) reasons.push('SCENE_REVISION_CHANGED');
	for (const lane of timeline.lanes) {
		const source = current.sources.find((candidate) => candidate.evidenceId === lane.evidenceId);
		if (!source) {
			reasons.push(`SOURCE_MISSING:${lane.evidenceId}`);
			continue;
		}
		if (source.sourceRevision !== lane.sourceRevision) reasons.push(`SOURCE_REVISION_CHANGED:${lane.evidenceId}`);
		if (source.analysisRevision !== lane.analysisRevision) reasons.push(`ANALYSIS_REVISION_CHANGED:${lane.evidenceId}`);
		if (source.calibrationTransformRevision !== lane.calibrationTransformRevision) {
			reasons.push(`CALIBRATION_REVISION_CHANGED:${lane.evidenceId}`);
		}
	}
	return reasons;
}

/** Read one lane at one media time. Fails closed on a stale or altered timeline. */
export function sampleSceneObservationTimelineV1(
	timeline: SceneObservationTimelineV1,
	current: SceneTimelineCurrentStateV1,
	evidenceId: string,
	timeMs: number
): { clockId: string; timeMs: number; observations: TimelineObservationV1[]; activeEvents: TimelineEventIntervalV1[] } {
	const { timelineSha256, ...body } = timeline;
	if (hashTimeline(body) !== timelineSha256) throw new Error('TIMELINE_HASH_MISMATCH');
	const stale = findSceneTimelineStalenessV1(timeline, current);
	if (stale.length) throw new Error(`TIMELINE_STALE:${stale.join(',')}`);
	if (!Number.isSafeInteger(timeMs) || timeMs < 0) throw new RangeError('TIMELINE_TIME_INVALID');
	const lane = timeline.lanes.find((candidate) => candidate.evidenceId === evidenceId);
	if (!lane) throw new Error('TIMELINE_UNKNOWN_LANE');
	return {
		clockId: lane.clockId,
		timeMs,
		observations: lane.observations.filter((observation) => observation.timeMs === timeMs),
		activeEvents: lane.events.filter((event) => timeMs >= event.startMs && timeMs < event.endMs)
	};
}
