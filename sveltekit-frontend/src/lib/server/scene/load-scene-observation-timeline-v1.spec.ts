// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

vi.mock('$lib/server/db/client.js', () => ({ db: {} }));
vi.mock('$lib/server/case-access.js', () => ({ getAuthorizedCase: vi.fn() }));
vi.mock('$lib/server/env.server.js', () => ({ ENV: {} }));
vi.mock('$lib/server/scene-document-revisions-v1.js', () => ({
	readSceneDocumentRevisionV1: vi.fn(),
	validateSceneVideoEventBindingsV1: vi.fn()
}));

import { loadSceneObservationTimelineV1, type SceneTimelineLoaderDepsV1 } from './load-scene-observation-timeline-v1.js';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const HEX = 'c'.repeat(64);
const REV = `sha256:${HEX}`;
const [CASE, SCENE, EVIDENCE, MEDIA, WALL, PROPOSAL] = [1, 2, 3, 4, 5, 6].map(uuid) as [string, string, string, string, string, string];

const binding = (eventId: string, timeBasis: 'MEDIA_ELAPSED' | 'SOURCE_WALL_CLOCK', clockId: string) => ({
	evidenceId: EVIDENCE, sourceRevision: REV, analysisRevision: 'a1', eventId, startMs: 100, endMs: 300,
	reviewState: 'APPROVED_FOR_SCENE_PROPOSAL' as const, sourceClock: { clockId, timeBasis, uncertaintyMs: 0 }
});

const eventTimeline = {
	schema: 'atlas.video-event-timeline.v1', processingRevision: 'video-event-fusion-v1', status: 'PROPOSED',
	orderingSemantics: 'SOURCE_TIME_DISPLAY_ONLY_NOT_CAUSAL', bucketWidthMs: 10_000, omittedObservationCount: 0,
	canonicalAuthority: false, caseId: CASE, evidenceId: EVIDENCE, sourceRevision: REV, analysisRevision: 'a1',
	events: [{
		eventId: PROPOSAL, startMs: 500, endMs: 900, label: 'proposal', summary: 'unreviewed', sourceReferences: [{ kind: 'transcript_segment', referenceId: uuid(7), transcriptId: uuid(8), segmentIndex: 0, startMs: 500, endMs: 900, text: 'x', modelRevision: null }],
		reviewStatus: 'UNREVIEWED_PROPOSAL', sceneAdmission: 'NOT_ADMITTED'
	}]
};

function deps(overrides: Partial<SceneTimelineLoaderDepsV1> = {}): SceneTimelineLoaderDepsV1 {
	return {
		persistenceEnabled: () => true,
		authorizeCase: async () => ({ id: CASE }),
		readRevision: async () => ({
			revision: 2, manifestSha256: HEX,
			manifest: { objects: [], videoEventBindings: [binding(MEDIA, 'MEDIA_ELAPSED', 'cam-1'), binding(WALL, 'SOURCE_WALL_CLOCK', 'wall')] }
		}) as never,
		readEvidence: async () => [{ id: EVIDENCE, caseId: CASE, hash: HEX, aiAnalysis: { videoAnalysis: { analysisRevision: 'a1', eventTimeline } } }],
		...overrides
	};
}

const scope = { caseId: CASE, sceneId: SCENE, actorId: 1 };

describe('loadSceneObservationTimelineV1', () => {
	it('places media events, lists wall-clock events and unreviewed proposals', async () => {
		const loaded = await loadSceneObservationTimelineV1(scope, deps());
		expect(loaded.timeline!.sceneRevision).toBe(2);
		expect(loaded.timeline!.lanes[0]!.events.map((event) => event.eventId)).toEqual([MEDIA]);
		expect(loaded.timeline!.excludedEvents).toEqual([{
			eventId: WALL, evidenceId: EVIDENCE, reason: 'CLOCK_NOT_COMPARABLE',
			startMs: 100, endMs: 300, timeBasis: 'SOURCE_WALL_CLOCK', clockId: 'wall'
		}]);
		expect(loaded.unreviewedProposals).toEqual([{ evidenceId: EVIDENCE, eventId: PROPOSAL, startMs: 500, endMs: 900, label: 'proposal' }]);
	});

	it('fails closed before reading when the case is not authorized', async () => {
		const readRevision = vi.fn();
		await expect(loadSceneObservationTimelineV1(scope, deps({ authorizeCase: async () => null, readRevision })))
			.rejects.toThrow('TIMELINE_CASE_NOT_AUTHORIZED');
		expect(readRevision).not.toHaveBeenCalled();
	});

	it('rejects missing evidence', async () => {
		await expect(loadSceneObservationTimelineV1(scope, deps({ readEvidence: async () => [] })))
			.rejects.toThrow(`TIMELINE_SOURCE_UNAVAILABLE:${EVIDENCE}`);
	});
});
