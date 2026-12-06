import { sql } from 'drizzle-orm';

export function buildEvidenceFtsQueryV1(input: {
	caseId?: string;
	actorId: number;
	query: string;
	limit: number;
}) {
	const scope = input.caseId
		? sql`e.case_id = ${input.caseId}`
		: sql`((e.case_id IS NULL AND (e.user_id = ${input.actorId} OR e.uploaded_by = ${input.actorId})) OR c.user_id = ${input.actorId} OR c.assigned_attorney = ${input.actorId})`;

	return sql`
		SELECT e.id, e.title, e.description, e.summary, e.file_name AS "fileName",
			ts_rank_cd(e.search_vector, plainto_tsquery('english', ${input.query})) AS rank
		FROM evidence e
		LEFT JOIN cases c ON c.id = e.case_id
		WHERE e.deleted_at IS NULL
			AND ${scope}
			AND e.search_vector @@ plainto_tsquery('english', ${input.query})
		ORDER BY rank DESC, e.id
		LIMIT ${input.limit}
	`;
}

/** @deprecated Legacy name; this query uses PostgreSQL FTS `ts_rank_cd`, not BM25. */
export const buildEvidenceBm25QueryV1 = buildEvidenceFtsQueryV1;
