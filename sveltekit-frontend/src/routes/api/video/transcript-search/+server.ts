import { json } from '@sveltejs/kit';
import { z } from 'zod';
import type { RequestHandler } from './$types';
import { isAdminRole } from '$lib/server/auth-utils.js';
import { pool, withCanonicalReadOnlyQueryBudget } from '$lib/server/db/client.js';
import {
	ALLOWED_EG2_VIDEO_REPRESENTATIONS_V1,
	VIDEO_TRANSCRIPT_QDRANT_COLLECTION_V1,
	type AllowedEg2VideoRepresentationV1
} from '$lib/server/video/video-transcript-index-contract-v1.js';

export interface TranscriptRowV1 {
	id: string;
	evidenceId: string | null;
	caseId: string | null;
	language: string | null;
	duration: number | null;
	segmentCount: number | null;
	whisperModel: string | null;
	library: string | null;
	preview: string;
	rank: number;
	createdAt: string | null;
}

export interface TranscriptEg2ProjectionRefV1 {
	segmentKey: string;
	representationId: AllowedEg2VideoRepresentationV1;
	representationRevision: string;
	qdrantCollection: string;
	qdrantPointId: string | null;
	projectionRevision: string | null;
	payloadSchemaVersion: string;
}

export interface TranscriptSegmentRowV1 {
	id: string;
	evidenceId: string | null;
	startMs: number;
	endMs: number;
	text: string;
	translatedText: string | null;
	language: string | null;
	confidence: number | null;
	model: string | null;
	library: string | null;
	rank: number;
	eg2Projection: TranscriptEg2ProjectionRefV1 | null;
	createdAt: string | null;
}

/** Coding and study video library text. Not case evidence: it has no evidence or case id. */
export interface LibraryTranscriptChunkRowV1 {
	segmentKey: string;
	library: string;
	title: string;
	relativePath: string;
	startMs: number;
	endMs: number;
	text: string;
	rank: number;
}

export interface TranscriptSearchResponseV1 {
	ok: boolean;
	query: string;
	library: string | null;
	representationId: AllowedEg2VideoRepresentationV1 | null;
	qdrantCollection: typeof VIDEO_TRANSCRIPT_QDRANT_COLLECTION_V1;
	total: number;
	transcripts: TranscriptRowV1[];
	segments: TranscriptSegmentRowV1[];
	libraryChunks: LibraryTranscriptChunkRowV1[];
	error: string | null;
}

const QuerySchema = z.object({
	q: z.string().trim().max(300).default(''),
	library: z.string().trim().min(1).max(80).optional(),
	representationId: z.enum(ALLOWED_EG2_VIDEO_REPRESENTATIONS_V1).optional(),
	limit: z.coerce.number().int().min(1).max(100).default(25)
});

function emptyResponse(
	query: string,
	library: string | null,
	representationId: AllowedEg2VideoRepresentationV1 | null,
	error: string
): TranscriptSearchResponseV1 {
	return {
		ok: false,
		query,
		library,
		representationId,
		qdrantCollection: VIDEO_TRANSCRIPT_QDRANT_COLLECTION_V1,
		total: 0,
		transcripts: [],
		segments: [],
		libraryChunks: [],
		error
	};
}

function toIso(value: unknown): string | null {
	if (!value) return null;
	if (value instanceof Date) return value.toISOString();
	return String(value);
}

/**
 * Video library text. A failure here (for example a database without the table) leaves the list
 * empty rather than failing the evidence search.
 */
async function searchLibraryChunks(
	q: string,
	library: string | null,
	limit: number
): Promise<LibraryTranscriptChunkRowV1[]> {
	if (q.length === 0) return [];
	const params: unknown[] = library === null ? [q, limit] : [q, limit, library];
	try {
		const result = await pool.query(
			`SELECT segment_key AS "segmentKey", library, title, relative_path AS "relativePath",
			        start_ms AS "startMs", end_ms AS "endMs", left(transcript_text, 600) AS text,
			        ts_rank_cd(search_tsv, websearch_to_tsquery('english', $1)) AS rank
			   FROM public.library_video_transcript_chunks_v1
			  WHERE search_tsv @@ websearch_to_tsquery('english', $1)${library === null ? '' : ' AND library = $3'}
			  ORDER BY rank DESC, title ASC, start_ms ASC
			  LIMIT $2`,
			params
		);
		return (result?.rows ?? []).map((r: Record<string, unknown>) => ({
			segmentKey: String(r.segmentKey),
			library: String(r.library),
			title: String(r.title),
			relativePath: String(r.relativePath),
			startMs: Number(r.startMs),
			endMs: Number(r.endMs),
			text: String(r.text ?? ''),
			rank: Number(r.rank ?? 0)
		}));
	} catch (err) {
		console.warn('[transcript-search] library chunk search failed:', err instanceof Error ? err.message : err);
		return [];
	}
}

/**
 * CPU-only, read-only FTS + pinned EG2 projection-reference search over:
 *   - `public.audio_transcripts` (`search_tsv` + `metadata` `jsonb_path_ops` GIN)
 *   - `public.evidence_transcript_segments` (`search_tsv` + `metadata_json` `jsonb_path_ops` GIN)
 *   - `public.library_video_transcript_chunks_v1` (video library text, only when `q` is given)
 *   - Optional `LEFT JOIN public.video_transcript_eg2_embeddings_v1` strictly when
 *     `representationId` is explicitly pinned (never mixes `:8094` Q8 and `:18094` TRT-RTX).
 *
 * Returns HTTP 200 with a stable empty JSON shape on internal database failures.
 */
export const GET: RequestHandler = async ({ url, locals }) => {
	const search = url?.searchParams ?? new URLSearchParams();
	const rawLibrary = search.get('library');
	const rawRep = search.get('representationId');

	const user = locals?.user;
	if (!user?.id) {
		return json(emptyResponse('', null, null, 'Authentication required.'), { status: 401 });
	}
	const isAdmin = isAdminRole(user.role);
	let scopedUserId: number | null = null;
	if (!isAdmin) {
		const parsedUserId = Number(user.id);
		if (!Number.isSafeInteger(parsedUserId) || parsedUserId <= 0) {
			return json(
				emptyResponse('', null, null, 'Invalid user identity for case-scoped transcript search.'),
				{ status: 403 }
			);
		}
		scopedUserId = parsedUserId;
	}

	const parsed = QuerySchema.safeParse({
		q: search.get('q') ?? '',
		library: rawLibrary && rawLibrary.trim().length > 0 ? rawLibrary : undefined,
		representationId: rawRep && rawRep.trim().length > 0 ? rawRep : undefined,
		limit: search.get('limit') ?? undefined
	});

	if (!parsed.success) {
		return json(
			emptyResponse('', null, null, parsed.error.issues[0]?.message ?? 'Invalid search parameters.'),
			{ status: 400 }
		);
	}

	const { q, library, representationId, limit } = parsed.data;
	const lib = library ?? null;
	const rep = representationId ?? null;

	try {
		const { transcripts, segments, libraryChunks } = await withCanonicalReadOnlyQueryBudget(3000, async () => {
			const atParams: unknown[] = [];
			const atWhere: string[] = [];
			let atRankExpr = '0::real';

			if (q.length > 0) {
				atParams.push(q);
				const qIdx = atParams.length;
				atWhere.push(`at.search_tsv @@ websearch_to_tsquery('english', $${qIdx})`);
				atRankExpr = `ts_rank_cd(at.search_tsv, websearch_to_tsquery('english', $${qIdx}))`;
			}
			if (lib !== null) {
				atParams.push(JSON.stringify({ library: lib }));
				atWhere.push(`at.metadata @> $${atParams.length}::jsonb`);
			}
			if (scopedUserId !== null) {
				atParams.push(scopedUserId);
				const uIdx = atParams.length;
				atWhere.push(
					`((at.case_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.cases c WHERE c.id = at.case_id AND c.user_id = $${uIdx})) OR (at.case_id IS NULL AND EXISTS (SELECT 1 FROM public.evidence e WHERE e.id = at.evidence_id AND e.user_id = $${uIdx})))`
				);
			}
			atParams.push(limit);
			const atLimitIdx = atParams.length;
			const atWhereSql = atWhere.length > 0 ? `WHERE ${atWhere.join(' AND ')}` : '';
			const atSql = `
				SELECT at.id,
				       at.evidence_id AS "evidenceId",
				       at.case_id AS "caseId",
				       at.language,
				       at.duration,
				       at.segment_count AS "segmentCount",
				       at.whisper_model AS "whisperModel",
				       at.metadata->>'library' AS library,
				       left(coalesce(at.full_text, ''), 400) AS preview,
				       ${atRankExpr} AS rank,
				       at.created_at AS "createdAt"
				  FROM public.audio_transcripts at
				  ${atWhereSql}
				 ORDER BY ${q.length > 0 ? 'rank DESC, ' : ''}at.created_at DESC NULLS LAST, at.id ASC
				 LIMIT $${atLimitIdx}
			`;

			const segParams: unknown[] = [];
			const segWhere: string[] = [];
			let segRankExpr = '0::real';

			if (q.length > 0) {
				segParams.push(q);
				const qIdx = segParams.length;
				segWhere.push(`s.search_tsv @@ websearch_to_tsquery('english', $${qIdx})`);
				segRankExpr = `ts_rank_cd(s.search_tsv, websearch_to_tsquery('english', $${qIdx}))`;
			}
			if (lib !== null) {
				segParams.push(JSON.stringify({ library: lib }));
				segWhere.push(`s.metadata_json @> $${segParams.length}::jsonb`);
			}
			if (scopedUserId !== null) {
				segParams.push(scopedUserId);
				const uIdx = segParams.length;
				segWhere.push(
					`EXISTS (SELECT 1 FROM public.evidence e LEFT JOIN public.cases c ON c.id = e.case_id WHERE e.id = s.evidence_id AND ((e.case_id IS NOT NULL AND c.user_id = $${uIdx}) OR (e.case_id IS NULL AND e.user_id = $${uIdx})))`
				);
			}

			let segJoinSql = '';
			let segProjectionCols = `
				NULL::text AS "segmentKey",
				NULL::text AS "representationId",
				NULL::text AS "representationRevision",
				NULL::text AS "qdrantCollection",
				NULL::text AS "qdrantPointId",
				NULL::text AS "projectionRevision",
				NULL::text AS "payloadSchemaVersion"`;

			if (rep !== null) {
				segParams.push(rep);
				const repIdx = segParams.length;
				segJoinSql = `
					LEFT JOIN public.video_transcript_eg2_embeddings_v1 eg2
					       ON eg2.transcript_segment_id = s.id
					      AND eg2.representation_id = $${repIdx}`;
				segProjectionCols = `
					eg2.segment_key AS "segmentKey",
					eg2.representation_id AS "representationId",
					eg2.representation_revision AS "representationRevision",
					eg2.qdrant_collection AS "qdrantCollection",
					eg2.qdrant_point_id AS "qdrantPointId",
					eg2.projection_revision AS "projectionRevision",
					eg2.payload_schema_version AS "payloadSchemaVersion"`;
			}

			segParams.push(limit);
			const segLimitIdx = segParams.length;
			const segWhereSql = segWhere.length > 0 ? `WHERE ${segWhere.join(' AND ')}` : '';
			const segSql = `
				SELECT s.id,
				       s.evidence_id AS "evidenceId",
				       s.start_ms AS "startMs",
				       s.end_ms AS "endMs",
				       left(coalesce(s.text, ''), 600) AS text,
				       CASE WHEN s.translated_text IS NULL THEN NULL ELSE left(s.translated_text, 600) END AS "translatedText",
				       s.language,
				       s.confidence,
				       s.model,
				       s.metadata_json->>'library' AS library,
				       ${segRankExpr} AS rank,
				       ${segProjectionCols},
				       s.created_at AS "createdAt"
				  FROM public.evidence_transcript_segments s
				  ${segJoinSql}
				  ${segWhereSql}
				 ORDER BY ${q.length > 0 ? 'rank DESC, ' : ''}s.created_at DESC NULLS LAST, s.start_ms ASC, s.id ASC
				 LIMIT $${segLimitIdx}
			`;

			const [atRes, segRes] = await Promise.all([pool.query(atSql, atParams), pool.query(segSql, segParams)]);

			const mappedTranscripts: TranscriptRowV1[] = (atRes.rows ?? []).map((r: Record<string, unknown>) => ({
				id: String(r.id),
				evidenceId: r.evidenceId ? String(r.evidenceId) : null,
				caseId: r.caseId ? String(r.caseId) : null,
				language: r.language ? String(r.language) : null,
				duration: typeof r.duration === 'number' ? r.duration : r.duration != null ? Number(r.duration) : null,
				segmentCount:
					typeof r.segmentCount === 'number'
						? r.segmentCount
						: r.segmentCount != null
							? Number(r.segmentCount)
							: null,
				whisperModel: r.whisperModel ? String(r.whisperModel) : null,
				library: r.library ? String(r.library) : null,
				preview: String(r.preview ?? ''),
				rank: typeof r.rank === 'number' ? r.rank : Number(r.rank ?? 0),
				createdAt: toIso(r.createdAt)
			}));

			const mappedSegments: TranscriptSegmentRowV1[] = (segRes.rows ?? []).map((r: Record<string, unknown>) => ({
				id: String(r.id),
				evidenceId: r.evidenceId ? String(r.evidenceId) : null,
				startMs: Number(r.startMs ?? 0),
				endMs: Number(r.endMs ?? 0),
				text: String(r.text ?? ''),
				translatedText: r.translatedText != null ? String(r.translatedText) : null,
				language: r.language ? String(r.language) : null,
				confidence:
					typeof r.confidence === 'number' ? r.confidence : r.confidence != null ? Number(r.confidence) : null,
				model: r.model ? String(r.model) : null,
				library: r.library ? String(r.library) : null,
				rank: typeof r.rank === 'number' ? r.rank : Number(r.rank ?? 0),
				eg2Projection:
					r.segmentKey && r.representationId
						? {
								segmentKey: String(r.segmentKey),
								representationId: String(r.representationId) as AllowedEg2VideoRepresentationV1,
								representationRevision: String(r.representationRevision ?? ''),
								qdrantCollection: String(r.qdrantCollection ?? VIDEO_TRANSCRIPT_QDRANT_COLLECTION_V1),
								qdrantPointId: r.qdrantPointId ? String(r.qdrantPointId) : null,
								projectionRevision: r.projectionRevision ? String(r.projectionRevision) : null,
								payloadSchemaVersion: String(r.payloadSchemaVersion ?? 'eg2-turbo8-v1')
							}
						: null,
				createdAt: toIso(r.createdAt)
			}));

			const libraryRows = await searchLibraryChunks(q, lib, limit);

			return { transcripts: mappedTranscripts, segments: mappedSegments, libraryChunks: libraryRows };
		});

		const body: TranscriptSearchResponseV1 = {
			ok: true,
			query: q,
			library: lib,
			representationId: rep,
			qdrantCollection: VIDEO_TRANSCRIPT_QDRANT_COLLECTION_V1,
			total: transcripts.length + segments.length + libraryChunks.length,
			transcripts,
			segments,
			libraryChunks,
			error: null
		};
		return json(body, { status: 200 });
	} catch (err) {
		return json(
			emptyResponse(q, lib, rep, err instanceof Error ? err.message : 'Transcript search failed.'),
			{ status: 200 }
		);
	}
};
