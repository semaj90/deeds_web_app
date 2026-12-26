/**
 * MAP-05: read-only loader for the scene observation timeline.
 *
 * Reads the latest hash-verified scene revision through its existing owner, after case
 * authorization, and compiles against the current evidence rows. Nothing is cached or
 * written, so calling it again after a review save is the recompile.
 *
 * Observation manifests and observation-to-object links have no persisted owner yet, so
 * the trusted caller supplies them.
 */
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { getAuthorizedCase } from '$lib/server/case-access.js';
import { db } from '$lib/server/db/client.js';
import { evidence } from '$lib/server/db/schema-postgres.js';
import { ENV } from '$lib/server/env.server.js';
import { videoEventTimelineV1Schema } from '$lib/server/features/evidence/video/video-event-fusion-v1.js';
import { readSceneDocumentRevisionV1, validateSceneVideoEventBindingsV1 } from '$lib/server/scene-document-revisions-v1.js';
import {
	compileSceneObservationTimelineV1,
	type SceneObservationTimelineInputV1,
	type SceneObservationTimelineV1,
	type SceneTimelineCurrentStateV1
} from './scene-observation-timeline-v1.js';

type EvidenceRow = { id: string; caseId: string | null; hash: string | null; aiAnalysis: unknown };

/** A current video event that no reviewer has approved. Listed only, never placed on a lane. */
export interface UnreviewedTimelineProposalV1 {
	evidenceId: string;
	eventId: string;
	/** Media-elapsed milliseconds of the source video. */
	startMs: number;
	endMs: number;
	label: string;
}

export interface LoadedSceneObservationTimelineV1 {
	manifestSha256: string;
	/** Null when the revision has no source-linked event and no manifest was supplied. */
	timeline: SceneObservationTimelineV1 | null;
	current: SceneTimelineCurrentStateV1;
	unreviewedProposals: UnreviewedTimelineProposalV1[];
}

const defaults = {
	persistenceEnabled: () => Boolean(ENV.SCENE_PERSISTENCE_ENABLED),
	authorizeCase: (caseId: string, actorId: number): Promise<unknown> => getAuthorizedCase(caseId, actorId),
	readRevision: (input: { caseId: string; sceneId: string }) => readSceneDocumentRevisionV1(input),
	readEvidence: (caseId: string, ids: string[]): Promise<EvidenceRow[]> =>
		db.select({ id: evidence.id, caseId: evidence.caseId, hash: evidence.hash, aiAnalysis: evidence.aiAnalysis })
			.from(evidence)
			.where(and(eq(evidence.caseId, caseId), inArray(evidence.id, ids), isNull(evidence.deletedAt)))
};

export type SceneTimelineLoaderDepsV1 = typeof defaults;

function videoAnalysisOf(row: EvidenceRow): { analysisRevision?: unknown; eventTimeline?: unknown } | null {
	const analysis = (row.aiAnalysis as { videoAnalysis?: unknown } | null)?.videoAnalysis;
	return analysis && typeof analysis === 'object' ? analysis : null;
}

export async function loadSceneObservationTimelineV1(
	input: {
		caseId: string;
		sceneId: string;
		actorId: number;
		manifests?: SceneObservationTimelineInputV1['manifests'];
		objectBindings?: SceneObservationTimelineInputV1['objectBindings'];
	},
	deps: SceneTimelineLoaderDepsV1 = defaults
): Promise<LoadedSceneObservationTimelineV1> {
	const { caseId, sceneId, actorId, manifests = [], objectBindings = [] } = input;
	if (!await deps.authorizeCase(caseId, actorId)) throw new Error('TIMELINE_CASE_NOT_AUTHORIZED');
	if (!deps.persistenceEnabled()) throw new Error('TIMELINE_SCENE_PERSISTENCE_DISABLED');
	const saved = await deps.readRevision({ caseId, sceneId });
	if (!saved) throw new Error('TIMELINE_SCENE_REVISION_NOT_FOUND');
	const scene = saved.manifest;
	const events = scene.videoEventBindings ?? [];

	const ids = [...new Set([...events.map((event) => event.evidenceId), ...manifests.map((item) => item.evidenceId)])].sort();
	const rows = ids.length ? await deps.readEvidence(caseId, ids) : [];
	// Rejects a saved event whose source changed or whose review approval no longer holds.
	validateSceneVideoEventBindingsV1({ caseId, manifest: scene, evidenceRows: rows });

	const unreviewedProposals: UnreviewedTimelineProposalV1[] = [];
	const sources = ids.map((evidenceId) => {
		const row = rows.find((candidate) => candidate.id === evidenceId && candidate.caseId === caseId);
		if (!row?.hash) throw new Error(`TIMELINE_SOURCE_UNAVAILABLE:${evidenceId}`);
		const sourceRevision = row.hash.startsWith('sha256:') ? row.hash : `sha256:${row.hash}`;
		const video = videoAnalysisOf(row);
		const analysisRevision = video?.analysisRevision;
		if (typeof analysisRevision !== 'string') throw new Error(`TIMELINE_SOURCE_ANALYSIS_UNAVAILABLE:${evidenceId}`);

		const proposals = videoEventTimelineV1Schema.safeParse(video?.eventTimeline);
		if (proposals.success && proposals.data.caseId === caseId && proposals.data.evidenceId === evidenceId &&
			proposals.data.sourceRevision === sourceRevision && proposals.data.analysisRevision === analysisRevision) {
			for (const { eventId, startMs, endMs, label, reviewStatus } of proposals.data.events) {
				if (reviewStatus === 'UNREVIEWED_PROPOSAL') unreviewedProposals.push({ evidenceId, eventId, startMs, endMs, label });
			}
		}

		// One media clock per source. With none, or several that disagree, no event is placed.
		const clocks = [...new Set(events.flatMap(({ evidenceId: owner, sourceClock }) =>
			owner === evidenceId && sourceClock?.timeBasis === 'MEDIA_ELAPSED' ? [sourceClock.clockId] : []))];
		return {
			evidenceId,
			sourceRevision,
			analysisRevision,
			// No current calibration owner: a manifest claiming one is rejected by the compiler.
			calibrationTransformRevision: null,
			clockId: clocks.length === 1 ? clocks[0]! : `unresolved:${evidenceId}`
		};
	});
	unreviewedProposals.sort((a, b) => a.evidenceId.localeCompare(b.evidenceId) || a.startMs - b.startMs || a.eventId.localeCompare(b.eventId));

	const timeline = sources.length ? compileSceneObservationTimelineV1({
		scene: {
			sceneId,
			caseId,
			revision: saved.revision,
			objects: scene.objects,
			videoEventBindings: events,
			sceneTimelineCues: scene.sceneTimelineCues ?? []
		},
		sources,
		manifests,
		objectBindings
	}) : null;

	return {
		manifestSha256: saved.manifestSha256,
		timeline,
		current: {
			sceneId,
			sceneRevision: saved.revision,
			sources: sources.map(({ clockId: _clockId, ...source }) => source)
		},
		unreviewedProposals
	};
}
