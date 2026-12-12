/**
 * GET /api/admin/atlas/docs-corpus/search?q=...&limit=10[&product=...&productVersion=...] (READ ONLY).
 * Precedence: canonical Postgres FTS when admitted rows exist, else local lexical over the
 * reference/generated corpora. No web search, no Qdrant.
 */
import { json, type RequestHandler } from '@sveltejs/kit';
import { z } from 'zod';
import { pool } from '$lib/server/db/client';
import { requireAdmin } from '$lib/server/auth-utils';
import { findRepoRoot, searchDocCorpus } from '$lib/server/atlas/docs/doc-intelligence-read-model.js';
import { buildVerifiedCitationPreviewV1, MAX_EXTERNAL_DOC_CITATIONS, readVerifiedCanonicalDocChunksV1 } from '$lib/server/atlas/docs/external-doc-citation-readback-v1.js';

const querySchema = z.object({
	q: z.string().trim().min(2).max(300),
	limit: z.coerce.number().int().min(1).max(MAX_EXTERNAL_DOC_CITATIONS).default(MAX_EXTERNAL_DOC_CITATIONS),
	product: z.string().trim().max(100).optional(),
	productVersion: z.string().trim().max(100).optional()
});

export const GET: RequestHandler = async (event) => {
	requireAdmin(event);
	const parsed = querySchema.safeParse(Object.fromEntries(event.url.searchParams));
	if (!parsed.success) return json({ query: '', mode: 'LOCAL_LEXICAL', hits: [], postgresNote: null, citationReadback: null, error: 'INVALID_QUERY' }, { status: 400 });
	const result = await searchDocCorpus({ pool, root: findRepoRoot(), q: parsed.data.q, limit: parsed.data.limit, product: parsed.data.product || null, productVersion: parsed.data.productVersion || null });
	if (result.mode !== 'POSTGRES_FTS' || result.hits.length === 0) return json({ ...result, citationReadback: null }, { headers: { 'Cache-Control': 'no-store' } });
	try {
		const readback = await readVerifiedCanonicalDocChunksV1({ pool, hits: result.hits });
		return json({ ...result, citationReadback: {
			status: readback.status,
			citations: readback.citations.map(({ chunkId, sourceRevision, chunkEvidenceRevision, startByte, endByte, chunkChecksum, verifiedText }) => ({
				chunkId,
				sourceRevision,
				chunkEvidenceRevision,
				startByte,
				endByte,
				chunkChecksum,
				...buildVerifiedCitationPreviewV1({ verifiedText, sourceStartByte: startByte, query: parsed.data.q }),
			})),
			blockers: readback.blockers
		} }, { headers: { 'Cache-Control': 'no-store' } });
	} catch {
		return json({ ...result, citationReadback: { status: 'BLOCKED', citations: [], blockers: [{ chunkId: '', reason: 'CANONICAL_CITATION_READBACK_UNAVAILABLE' }] } }, { headers: { 'Cache-Control': 'no-store' } });
	}
};
