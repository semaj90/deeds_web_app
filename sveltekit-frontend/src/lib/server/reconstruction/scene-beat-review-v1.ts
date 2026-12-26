/**
 * SCENE-16 — cited story beats. The model proposes beats from supplied transcript segments; this
 * review rejects every beat whose citations do not match a supplied segment and source revision.
 * Rejected beats are returned with a reason so nothing disappears silently. Nothing is saved.
 */
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { db } from '$lib/server/db/client.js';
import { evidence, whisperSegments } from '$lib/server/db/schema-postgres.js';
import { formatEvidenceSourceRevisionV1 } from '$lib/server/evidence-source-revision-v1.js';
import type { SceneIntentEvent } from './crime-scene-schema.js';

const MAX_EVIDENCE = 4;
const MAX_SEGMENTS = 60;
const MAX_SEGMENT_CHARS = 280;

export type SceneBeatSegmentV1 = {
	evidenceId: string; sourceRevision: string; segmentId: string; startMs: number; endMs: number; text: string;
};
export type SceneBeatRejectionV1 = 'UNCITED' | 'CITATION_NOT_SUPPLIED' | 'SOURCE_REVISION_MISMATCH';
export type SceneBeatReviewV1 = {
	schema: 'atlas.scene-beat-review.v1';
	accepted: string[];
	rejected: Array<{ eventId: string; reason: SceneBeatRejectionV1; event: SceneIntentEvent }>;
	suppliedSegments: number;
	canonicalAuthority: false;
};

/** Caller must authorize the case first. Only segments of the current source revision are returned. */
export async function loadSceneBeatSegmentsV1(
	caseId: string, evidenceIds: readonly string[], database: Pick<typeof db, 'select'> = db,
): Promise<SceneBeatSegmentV1[]> {
	const ids = [...new Set(evidenceIds)].sort().slice(0, MAX_EVIDENCE);
	if (!ids.length) return [];
	const items = await database.select({ id: evidence.id, hash: evidence.hash }).from(evidence)
		.where(and(eq(evidence.caseId, caseId), inArray(evidence.id, ids), isNull(evidence.deletedAt)));
	const revisions = new Map<string, string>();
	for (const item of items) if (item.hash) revisions.set(item.id, formatEvidenceSourceRevisionV1(item.hash));
	if (!revisions.size) return [];
	const rows = await database.select({
		id: whisperSegments.id, evidenceId: whisperSegments.evidenceId, startMs: whisperSegments.startMs,
		endMs: whisperSegments.endMs, text: whisperSegments.text,
		sourceRevision: sql<string | null>`${whisperSegments.metadata}->>'sourceRevision'`,
	}).from(whisperSegments).where(inArray(whisperSegments.evidenceId, [...revisions.keys()]))
		.orderBy(asc(whisperSegments.evidenceId), asc(whisperSegments.startMs), asc(whisperSegments.id)).limit(500);
	return rows.flatMap((row) => {
		const current = row.evidenceId ? revisions.get(row.evidenceId) : undefined;
		if (!row.evidenceId || !current || row.sourceRevision !== current || !row.text.trim()) return [];
		return [{ evidenceId: row.evidenceId, sourceRevision: current, segmentId: row.id, startMs: row.startMs, endMs: row.endMs, text: row.text }];
	}).slice(0, MAX_SEGMENTS);
}

export function formatSceneBeatSegmentsV1(segments: readonly SceneBeatSegmentV1[]): string {
	return JSON.stringify(segments.map(({ evidenceId, sourceRevision, startMs, endMs, text }) => ({
		source: 'transcript_segment', evidence_id: evidenceId, source_revision: sourceRevision,
		start_ms: startMs, end_ms: endMs, text: text.slice(0, MAX_SEGMENT_CHARS),
	})));
}

export function reviewSceneBeatsV1(
	events: readonly SceneIntentEvent[], segments: readonly SceneBeatSegmentV1[],
): SceneBeatReviewV1 & { events: SceneIntentEvent[] } {
	const revisions = new Map(segments.map((segment) => [segment.evidenceId, segment.sourceRevision]));
	const supplied = new Set(segments.map(({ evidenceId, startMs, endMs }) => `${evidenceId}|${startMs}|${endMs}`));
	const accepted: SceneIntentEvent[] = [];
	const rejected: SceneBeatReviewV1['rejected'] = [];
	for (const event of events) {
		let reason: SceneBeatRejectionV1 | null = event.citations.length ? null : 'UNCITED';
		for (const citation of event.citations) {
			// Only transcript segments are supplied, so any other source kind was made up.
			if (citation.source !== 'transcript_segment' || !supplied.has(`${citation.evidence_id}|${citation.start_ms}|${citation.end_ms}`)) {
				reason = 'CITATION_NOT_SUPPLIED';
				break;
			}
			if (revisions.get(citation.evidence_id) !== citation.source_revision) {
				reason = 'SOURCE_REVISION_MISMATCH';
				break;
			}
		}
		if (reason) rejected.push({ eventId: event.id, reason, event });
		// Speech is a statement, not a measurement of what happened.
		else accepted.push({ ...event, kind: 'hypothesis' });
	}
	return {
		schema: 'atlas.scene-beat-review.v1', accepted: accepted.map(({ id }) => id), rejected,
		suppliedSegments: segments.length, canonicalAuthority: false, events: accepted,
	};
}
