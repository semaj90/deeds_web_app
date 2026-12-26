// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { SCENE_OBSERVATION_MANIFEST_SCHEMA_V1 } from '$lib/server/reconstruction/scene-observation-manifest-v1.js';
import {
	compileSceneObservationTimelineV1,
	findSceneTimelineStalenessV1,
	sampleSceneObservationTimelineV1,
	type SceneObservationTimelineInputV1,
	type SceneTimelineCurrentStateV1
} from './scene-observation-timeline-v1.js';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const HEX = 'c'.repeat(64);
const REV = `sha256:${HEX}`;
const [CASE, SCENE, EVIDENCE, OBJECT, EVENT, CUE, JOB] = [1, 2, 3, 4, 5, 6, 7].map(uuid) as [string, string, string, string, string, string, string];
const OBS_A = `sha256:${'1'.repeat(64)}`;
const OBS_B = `sha256:${'2'.repeat(64)}`;
const stage = { status: 'NOT_RUN' as const, modelRevision: null };

const observation = (observationId: string, timestampMs: number) => ({
	observationId, frameIndex: timestampMs / 100, timestampMs, kind: 'detector_box' as const, label: 'person',
	confidence: 0.8, modelRevision: 'fixture', bbox: [1, 2, 3, 4] as [number, number, number, number],
	artifactUri: 'fixture://box', coordinateSpace: 'source_pixel' as const, reviewStatus: 'unreviewed' as const, reviewedBy: null
});

function input(): SceneObservationTimelineInputV1 {
	return {
		scene: {
			sceneId: SCENE, caseId: CASE, revision: 3,
			objects: [{
				objectId: OBJECT, parentObjectId: null, name: 'proxy', kind: 'MARKER', assetSha256: null, geometry: null,
				sourceBindings: [{ evidenceId: EVIDENCE, sourceRevision: REV }],
				transform: { translation: [0, 0, 0], rotationXyzw: [0, 0, 0, 1], scale: [1, 1, 1] }
			}],
			videoEventBindings: [{
				evidenceId: EVIDENCE, sourceRevision: REV, analysisRevision: 'a1', eventId: EVENT, startMs: 100, endMs: 300,
				reviewState: 'APPROVED_FOR_SCENE_PROPOSAL', sourceClock: { clockId: 'cam-1', timeBasis: 'MEDIA_ELAPSED', uncertaintyMs: 40 }
			}],
			sceneTimelineCues: [{
				cueId: CUE, eventId: EVENT, clockId: 'cam-1', timeBasis: 'MEDIA_ELAPSED', startMs: 100, endMs: 300, uncertaintyMs: 40,
				visualizationStatus: 'UNREVIEWED_ILLUSTRATION',
				source: { kind: 'EVIDENCE', evidenceId: EVIDENCE, sourceRevision: REV, analysisRevision: 'a1' },
				targets: [{ objectId: OBJECT, role: 'ACTOR' }], action: { type: 'visible_during_interval', visible: true }
			}]
		},
		sources: [{ evidenceId: EVIDENCE, sourceRevision: REV, analysisRevision: 'a1', calibrationTransformRevision: null, clockId: 'cam-1' }],
		manifests: [{
			schemaVersion: SCENE_OBSERVATION_MANIFEST_SCHEMA_V1, manifestId: 'm1', caseId: CASE, evidenceId: EVIDENCE,
			sourceSha256: HEX, sourceRevision: REV, analysisJobId: JOB, analysisRevision: 'a1', createdAt: '2026-12-25T00:00:00.000Z',
			coverage: {
				keyframeSampling: { status: 'COMPLETED', sampledCount: 2, omittedCount: 0, samplingRateFps: 10 },
				objectDetection: { ...stage, detectedCount: 2, confidenceThreshold: 0.3 },
				segmentation: { ...stage, maskCount: 0 },
				relativeDepth: { ...stage, depthMapCount: 0, isMonocularEstimate: true },
				ocrText: { status: 'NOT_RUN', engine: 'none', charCount: 0 },
				audioTranscription: { status: 'NOT_RUN', segmentCount: 0 }
			},
			objectsAndRegions: [observation(OBS_B, 200), observation(OBS_A, 100)]
		}],
		objectBindings: [{ observationId: OBS_A, objectId: OBJECT, reviewedBy: 9 }]
	};
}

const current = (): SceneTimelineCurrentStateV1 => ({
	sceneId: SCENE, sceneRevision: 3,
	sources: [{ evidenceId: EVIDENCE, sourceRevision: REV, analysisRevision: 'a1', calibrationTransformRevision: null }]
});

describe('scene observation timeline', () => {
	it('binds observations and reviewed intervals deterministically', () => {
		const timeline = compileSceneObservationTimelineV1(input());
		const reordered = input();
		reordered.manifests[0]!.objectsAndRegions!.reverse();
		expect(compileSceneObservationTimelineV1(reordered).timelineSha256).toBe(timeline.timelineSha256);
		expect(timeline.lanes[0]!.observations.map((o) => [o.timeMs, o.objectId])).toEqual([[100, OBJECT], [200, null]]);
		expect(timeline.lanes[0]!.events[0]!.objectIds).toEqual([OBJECT]);
	});

	it('returns exact-frame observations and half-open events without interpolation', () => {
		const timeline = compileSceneObservationTimelineV1(input());
		const at = (ms: number) => sampleSceneObservationTimelineV1(timeline, current(), EVIDENCE, ms);
		expect(at(100).observations).toHaveLength(1);
		expect(at(150).observations).toHaveLength(0);
		expect(at(150).activeEvents).toHaveLength(1);
		expect(at(300).activeEvents).toHaveLength(0);
	});

	it('invalidates on changed revisions and detects tampering', () => {
		const timeline = compileSceneObservationTimelineV1(input());
		const changed = current();
		changed.sceneRevision = 4;
		changed.sources = [{ ...changed.sources[0]!, analysisRevision: 'a2' }];
		expect(findSceneTimelineStalenessV1(timeline, changed)).toEqual(['SCENE_REVISION_CHANGED', `ANALYSIS_REVISION_CHANGED:${EVIDENCE}`]);
		expect(() => sampleSceneObservationTimelineV1(timeline, changed, EVIDENCE, 100)).toThrow('TIMELINE_STALE');
		timeline.lanes[0]!.events[0]!.endMs = 900;
		expect(() => sampleSceneObservationTimelineV1(timeline, current(), EVIDENCE, 100)).toThrow('TIMELINE_HASH_MISMATCH');
	});

	it('lists events whose clock cannot be compared instead of placing them', () => {
		const value = input();
		delete value.scene.videoEventBindings![0]!.sourceClock;
		value.scene.sceneTimelineCues = [];
		const timeline = compileSceneObservationTimelineV1(value);
		expect(timeline.lanes[0]!.events).toEqual([]);
		expect(timeline.excludedEvents).toEqual([{ eventId: EVENT, evidenceId: EVIDENCE, reason: 'NO_SOURCE_CLOCK', startMs: 100, endMs: 300, timeBasis: null, clockId: null }]);
	});

	it.each<[string, (v: SceneObservationTimelineInputV1) => void, string]>([
		['source revision', (v) => { v.sources[0]!.sourceRevision = `sha256:${'d'.repeat(64)}`; }, 'TIMELINE_SOURCE_REVISION_MISMATCH'],
		['analysis revision', (v) => { v.sources[0]!.analysisRevision = 'a2'; }, 'TIMELINE_ANALYSIS_REVISION_MISMATCH'],
		['case', (v) => { v.manifests[0]!.caseId = uuid(99); }, 'TIMELINE_CASE_MISMATCH'],
		['unknown object', (v) => { v.objectBindings[0]!.objectId = uuid(99); }, 'TIMELINE_UNKNOWN_OBJECT'],
		['unbound object source', (v) => { v.scene.objects[0]!.sourceBindings = []; }, 'TIMELINE_OBJECT_NOT_BOUND_TO_SOURCE_REVISION'],
		['binding without observation', (v) => { v.objectBindings[0]!.observationId = `sha256:${'9'.repeat(64)}`; }, 'TIMELINE_BINDING_WITHOUT_OBSERVATION'],
		['disputed observation', (v) => { v.manifests[0]!.objectsAndRegions![1]!.reviewStatus = 'disputed'; }, 'TIMELINE_DISPUTED_OBSERVATION_BOUND'],
		['uncalibrated world space', (v) => { v.manifests[0]!.objectsAndRegions![0]!.coordinateSpace = 'world_shared'; }, 'TIMELINE_CALIBRATION_REQUIRED'],
		['cue outside event', (v) => { v.scene.sceneTimelineCues![0]!.endMs = 400; }, 'TIMELINE_CUE_EVENT_MISMATCH']
	])('fails closed: %s', (_name, mutate, code) => {
		const value = input();
		mutate(value);
		expect(() => compileSceneObservationTimelineV1(value)).toThrow(code);
	});
});
