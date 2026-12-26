/**
 * CASE-SCENE-E2E-03: source lanes for one case, built from approved video events.
 *
 * Read only. Each video keeps its own media clock with an unknown uncertainty; nothing
 * is aligned here. The caller must have checked case access. Dispatch, alarm and
 * interview sources have no stored timed events yet, so they are not produced.
 */
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { db } from '$lib/server/db/client.js';
import { evidence } from '$lib/server/db/schema-postgres.js';
import { formatEvidenceSourceRevisionV1 } from '$lib/server/evidence-source-revision-v1.js';
import { videoEventTimelineV1Schema } from '$lib/server/features/evidence/video/video-event-fusion-v1.js';
import {
	compileCaseSceneSourceTimelineV1,
	type CaseSceneSourceTimelineInputV1,
	type CaseSceneSourceTimelineV1,
} from './case-scene-source-timeline-v1.js';

const MAX_LANES = 32;

export interface CaseSourceTimelineV1 {
	timeline: CaseSceneSourceTimelineV1;
	laneTitles: Record<string, string>;
	/** Videos left out because their event record does not match the current file. */
	excludedEvidenceIds: string[];
	truncated: boolean;
}

export async function loadCaseSourceTimelineV1(
	caseId: string,
	proposals: CaseSceneSourceTimelineInputV1['proposals'] = [],
): Promise<CaseSourceTimelineV1> {
	const rows = await db
		.select({
			id: evidence.id,
			title: evidence.title,
			hash: evidence.hash,
			eventTimeline: sql<unknown>`${evidence.aiAnalysis} #> '{videoAnalysis,eventTimeline}'`,
		})
		.from(evidence)
		.where(and(
			eq(evidence.caseId, caseId),
			isNull(evidence.deletedAt),
			sql`${evidence.aiAnalysis} #> '{videoAnalysis,eventTimeline}' IS NOT NULL`,
		))
		.orderBy(asc(evidence.id))
		.limit(MAX_LANES + 1);

	const lanes: CaseSceneSourceTimelineInputV1['lanes'] = [];
	const laneTitles: Record<string, string> = {};
	const excludedEvidenceIds: string[] = [];
	for (const row of rows.slice(0, MAX_LANES)) {
		const parsed = videoEventTimelineV1Schema.safeParse(row.eventTimeline);
		const current = row.hash ? formatEvidenceSourceRevisionV1(row.hash) : null;
		if (
			parsed.success === false || !current || parsed.data.sourceRevision !== current
			|| parsed.data.evidenceId !== row.id || parsed.data.caseId !== caseId
		) {
			excludedEvidenceIds.push(row.id);
			continue;
		}
		const events = parsed.data.events
			.filter((event) => event.reviewStatus === 'APPROVED')
			.slice(0, 2_000)
			.map(({ eventId, startMs, endMs, label }) => ({ eventId, startMs, endMs, label }));
		if (!events.length) continue;
		const laneId = `video:${row.id}`;
		lanes.push({
			laneId,
			sourceKind: 'camera',
			evidenceId: row.id,
			sourceRevision: current,
			clockId: `media:${row.id}`,
			timeBasis: 'MEDIA_ELAPSED',
			uncertaintyMs: null,
			events,
		});
		laneTitles[laneId] = row.title ?? row.id;
	}

	return {
		timeline: compileCaseSceneSourceTimelineV1({ caseId, lanes, proposals }),
		laneTitles,
		excludedEvidenceIds,
		truncated: rows.length > MAX_LANES,
	};
}
