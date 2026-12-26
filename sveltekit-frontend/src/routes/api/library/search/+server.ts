/**
 * GET  /api/library/search?q=...    — query-param form (used by admin + global search)
 * POST /api/library/search          — JSON body form: { query, limit?, jurisdiction?, corpusType? }
 *                                     (used by reader and node-detail pages)
 *
 * Hybrid search over legal library tables.
 * Fast-path: Go search service at GO_SEARCH_URL (4-way parallel fan-out).
 * Fallback:  Inline SQL (lexical + semantic, same as before).
 *
 * Both methods return { hits, results, total, meta } — `results` is an alias of `hits`
 * for backward-compat with pages that destructure `d.results`.
 */
import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { pool } from '$lib/server/db/client';
import { generateSingleEmbedding } from '$lib/server/grpc/embedding-client.js';
import { ENV } from '$lib/server/env.server.js';
import { cacheControl } from '$lib/server/middleware/cache-headers.js';
import { z } from 'zod';
import { recordSearchQuery } from '$lib/server/analytics/search-analytics.js';
import {
  authorizeLibraryDocumentV1,
  filterVisibleLibraryDocumentIdsV1,
  libraryVisibilityPredicateV1,
  normalizeLibraryActorIdV1,
} from '$lib/server/library/library-document-access-v1.js';

const MAX_BM25_TERMS = 12;

/** Build a safe ParadeDB term query against idx_legal_chunks_pgsearch_bm25 (strips operators/quotes). */
export function buildLegalChunkBm25Query(raw: string): string | null {
  const seen = new Set<string>();
  const terms: string[] = [];
  for (const part of String(raw ?? '').toLowerCase().split(/[^a-z0-9_]+/)) {
    if (part.length < 2 || seen.has(part)) continue;
    seen.add(part);
    terms.push(`chunk_text:${part}`);
    if (terms.length >= MAX_BM25_TERMS) break;
  }
  return terms.length > 0 ? terms.join(' AND ') : null;
}

const librarySearchSchema = z.object({
  q: z.string().min(2).max(1000),
  documentId: z.string().uuid().nullish(),
  jurisdiction: z.string().max(50).nullish(),
  corpusType: z.string().max(50).nullish(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

// POST body accepts `query` instead of `q`
const postBodySchema = z.object({
  query: z.string().min(2).max(1000),
  documentId: z.string().uuid().nullish(),
  jurisdiction: z.string().max(50).nullish(),
  corpusType: z.string().max(50).nullish(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

const GO_SEARCH_URL = ENV.GO_SEARCH_URL || '';
// The Go executor currently returns unscoped library candidates. Keep this
// route on its owner-filtered SQL path until the executor enforces the same
// shared-or-uploader visibility predicate before retrieval and scoring.
const GO_SEARCH_LIBRARY_VISIBILITY_SUPPORTED = false;

interface SearchParams {
  q: string;
  documentId?: string | null;
  jurisdiction?: string | null;
  corpusType?: string | null;
  limit: number;
  userId: string;
}

async function doSearch(p: SearchParams) {
  const { q, documentId, jurisdiction, corpusType, limit, userId } = p;

  // Authorization BEFORE analytics, embedding, Go fan-out, or any SQL over chunks.
  const actorId = normalizeLibraryActorIdV1(userId);
  if (actorId === null) return { hits: [], results: [], total: 0, meta: { retrievalMethod: 'not_run', reason: 'invalid_actor' } };
  if (documentId) {
    const access = await authorizeLibraryDocumentV1({ documentId, actorId });
    if (!access.allowed) return { hits: [], results: [], total: 0, meta: { retrievalMethod: 'not_run', reason: 'document_not_visible' } };
  }

  // Route-level analytics label: this endpoint may use Go, FTS-only, or
  // PostgreSQL FTS + weighted pgvector fusion, so it is not necessarily KAG.
  recordSearchQuery({ query: q, pipeline: 'library-search', cacheHit: false, userId });

  // Fast-path: Go search service (parallel fan-out: citation + FTS + pgvector + Qdrant)
  if (GO_SEARCH_URL && GO_SEARCH_LIBRARY_VISIBILITY_SUPPORTED && !documentId) {
    try {
      const goResp = await fetch(`${GO_SEARCH_URL}/search`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query: q,
          jurisdiction: jurisdiction ?? '',
          corpusType: corpusType ?? '',
          limit,
          userId,
        }),
        signal: AbortSignal.timeout(8000),
      });
      if (goResp.ok) {
        const data = await goResp.json();
        // The Go executor does not enforce uploader ownership: keep only visible documents.
        const rawHits = (data.hits ?? []) as Record<string, unknown>[];
        const visible = await filterVisibleLibraryDocumentIdsV1(
          rawHits.map((h) => String(h.documentId ?? '')),
          actorId,
        );
        const hits = rawHits.filter((h) => visible.has(String(h.documentId ?? ''))).map(formatGoHit);
        // The executor's total is unscoped; do not expose it after post-filtering.
        return { hits, results: hits, total: hits.length, meta: { ...data.meta, source: 'go-search-service', visibilityFilter: 'post-filtered-by-library-owner' } };
      }
      // Non-200 → fall through to inline SQL
    } catch {
      // Go service unavailable → fall through
    }
  }

  // Fallback: inline SQL (existing logic)
  let queryEmbedding: number[] | null = null;
  try {
    queryEmbedding = await generateSingleEmbedding(q.slice(0, 512));
  } catch {
    // Lexical-only fallback
  }

  const filters: string[] = [];
  const params: unknown[] = [q, actorId];
  let paramIdx = 3;
  filters.push(libraryVisibilityPredicateV1(2));

  if (documentId) {
    params.push(documentId);
    filters.push(`ld.id = $${paramIdx++}::uuid`);
  }
  if (jurisdiction) {
    params.push(jurisdiction);
    filters.push(`j.code = $${paramIdx++}`);
  }
  if (corpusType) {
    params.push(corpusType);
    filters.push(`ld.corpus_type = $${paramIdx++}::corpus_type`);
  }

  const whereClause = filters.length ? `AND ${filters.join(' AND ')}` : '';

  if (queryEmbedding) {
    // Hybrid: ParadeDB BM25 on legal_chunks (normalized score/(1+score)) + pgvector cosine,
    // with automatic fallback to PostgreSQL FTS ts_rank if BM25 is unavailable.
    const bm25Query = buildLegalChunkBm25Query(q);
    if (bm25Query) {
      const bm25Params = [bm25Query, ...params.slice(1)];
      bm25Params.push(`[${queryEmbedding.join(',')}]`);
      const bm25EmbParam = paramIdx;
      bm25Params.push(limit * 2);
      const bm25FetchParam = paramIdx + 1;
      bm25Params.push(limit);
      const bm25LimitParam = paramIdx + 2;
      const bm25HybridQuery = `
			WITH lexical AS (
			  SELECT lc.id AS chunk_id, ln.id AS node_id, ln.document_id,
			         ld.title, ld.corpus_type, ld.source_type, ld.is_official, ld.official_url,
			         ln.heading, ln.citation_label, ln.node_path, ln.node_type,
			         lc.page_start, lc.page_end,
			         (paradedb.score(lc.id) / (1.0 + paradedb.score(lc.id))) AS lex_score,
			         lc.chunk_text AS snippet,
			         j.code AS jcode, j.name AS jname
			  FROM legal_chunks lc
			  JOIN legal_nodes ln ON ln.id = lc.legal_node_id
			  JOIN library_documents ld ON ld.id = ln.document_id
			  LEFT JOIN jurisdictions j ON j.id = ld.jurisdiction_id
			  WHERE lc.id @@@ paradedb.parse($1)
			  ${whereClause}
			  ORDER BY lex_score DESC LIMIT $${bm25FetchParam}
			),
			semantic AS (
			  SELECT lc.id AS chunk_id, ln.id AS node_id, ln.document_id,
			         ld.title, ld.corpus_type, ld.source_type, ld.is_official, ld.official_url,
			         ln.heading, ln.citation_label, ln.node_path, ln.node_type,
			         lc.page_start, lc.page_end,
			         1 - (lc.embedding <=> $${bm25EmbParam}::vector) AS sem_score,
			         lc.chunk_text AS snippet,
			         j.code AS jcode, j.name AS jname
			  FROM legal_chunks lc
			  JOIN legal_nodes ln ON ln.id = lc.legal_node_id
			  JOIN library_documents ld ON ld.id = ln.document_id
			  LEFT JOIN jurisdictions j ON j.id = ld.jurisdiction_id
			  WHERE lc.embedding IS NOT NULL
			    AND (1 - (lc.embedding <=> $${bm25EmbParam}::vector)) >= 0.45
			  ${whereClause}
			  ORDER BY lc.embedding <=> $${bm25EmbParam}::vector LIMIT $${bm25FetchParam}
			),
			combined AS (
			  SELECT coalesce(l.chunk_id, s.chunk_id) AS chunk_id,
			         coalesce(l.node_id, s.node_id) AS node_id,
			         coalesce(l.document_id, s.document_id) AS document_id,
			         coalesce(l.title, s.title) AS title,
			         coalesce(l.citation_label, s.citation_label) AS citation_label,
			         coalesce(l.heading, s.heading) AS heading,
			         coalesce(l.node_path, s.node_path) AS node_path,
			         coalesce(l.node_type, s.node_type) AS node_type,
			         coalesce(l.corpus_type, s.corpus_type) AS corpus_type,
			         coalesce(l.source_type, s.source_type) AS source_type,
			         coalesce(l.is_official, s.is_official) AS is_official,
			         coalesce(l.official_url, s.official_url) AS official_url,
			         coalesce(l.page_start, s.page_start) AS page_start,
			         coalesce(l.page_end, s.page_end) AS page_end,
			         coalesce(l.snippet, s.snippet) AS snippet,
			         coalesce(l.jcode, s.jcode) AS jcode,
			         coalesce(l.jname, s.jname) AS jname,
			         coalesce(l.lex_score, 0) * 0.4 + coalesce(s.sem_score, 0) * 0.6 AS score,
			         CASE
			           WHEN l.chunk_id IS NOT NULL AND s.chunk_id IS NOT NULL THEN 'fused'
			           WHEN s.chunk_id IS NOT NULL THEN 'vector'
			           ELSE 'bm25'
			         END AS match_type
			  FROM lexical l
			  FULL OUTER JOIN semantic s USING (chunk_id)
			)
			SELECT * FROM combined ORDER BY score DESC LIMIT $${bm25LimitParam}`;
      try {
        const res = await pool.query(bm25HybridQuery, bm25Params);
        const hits = res.rows.map(formatHit);
        return {
          hits,
          results: hits,
          total: res.rowCount ?? 0,
          meta: {
            retrievalMethod: 'paradedb_bm25_weighted_linear_fusion',
            lexicalMethod: 'paradedb_bm25_normalized',
            semanticMethod: 'pgvector_cosine',
            weights: { lexical: 0.4, semantic: 0.6 },
          },
        };
      } catch (err) {
        console.warn('[library/search] BM25 hybrid failed, falling back to FTS:', err instanceof Error ? err.message : err);
      }
    }

    // Hybrid fallback: PostgreSQL FTS ts_rank + cosine, weighted 0.4/0.6
    params.push(`[${queryEmbedding.join(',')}]`);
    const embeddingParam = paramIdx++;
    params.push(limit * 2); // Fetch more for reranking
    const fetchParam = paramIdx++;

    const hybridQuery = `
			WITH lexical AS (
			  SELECT lc.id AS chunk_id, ln.id AS node_id, ln.document_id,
			         ld.title, ld.corpus_type, ld.source_type, ld.is_official, ld.official_url,
			         ln.heading, ln.citation_label, ln.node_path, ln.node_type,
			         lc.page_start, lc.page_end,
			         ts_rank(ln.tsv, plainto_tsquery('english', $1)) AS lex_score,
			         lc.chunk_text AS snippet,
			         j.code AS jcode, j.name AS jname
			  FROM legal_chunks lc
			  JOIN legal_nodes ln ON ln.id = lc.legal_node_id
			  JOIN library_documents ld ON ld.id = ln.document_id
			  LEFT JOIN jurisdictions j ON j.id = ld.jurisdiction_id
			  WHERE ln.tsv @@ plainto_tsquery('english', $1)
			  ${whereClause}
			  ORDER BY lex_score DESC LIMIT $${fetchParam}
			),
			semantic AS (
			  SELECT lc.id AS chunk_id, ln.id AS node_id, ln.document_id,
			         ld.title, ld.corpus_type, ld.source_type, ld.is_official, ld.official_url,
			         ln.heading, ln.citation_label, ln.node_path, ln.node_type,
			         lc.page_start, lc.page_end,
			         1 - (lc.embedding <=> $${embeddingParam}::vector) AS sem_score,
			         lc.chunk_text AS snippet,
			         j.code AS jcode, j.name AS jname
			  FROM legal_chunks lc
			  JOIN legal_nodes ln ON ln.id = lc.legal_node_id
			  JOIN library_documents ld ON ld.id = ln.document_id
			  LEFT JOIN jurisdictions j ON j.id = ld.jurisdiction_id
			  WHERE lc.embedding IS NOT NULL
			    AND (1 - (lc.embedding <=> $${embeddingParam}::vector)) >= 0.45
			  ${whereClause}
			  ORDER BY lc.embedding <=> $${embeddingParam}::vector LIMIT $${fetchParam}
			),
			combined AS (
			  SELECT coalesce(l.chunk_id, s.chunk_id) AS chunk_id,
			         coalesce(l.node_id, s.node_id) AS node_id,
			         coalesce(l.document_id, s.document_id) AS document_id,
			         coalesce(l.title, s.title) AS title,
			         coalesce(l.citation_label, s.citation_label) AS citation_label,
			         coalesce(l.heading, s.heading) AS heading,
			         coalesce(l.node_path, s.node_path) AS node_path,
			         coalesce(l.node_type, s.node_type) AS node_type,
			         coalesce(l.corpus_type, s.corpus_type) AS corpus_type,
			         coalesce(l.source_type, s.source_type) AS source_type,
			         coalesce(l.is_official, s.is_official) AS is_official,
			         coalesce(l.official_url, s.official_url) AS official_url,
			         coalesce(l.page_start, s.page_start) AS page_start,
			         coalesce(l.page_end, s.page_end) AS page_end,
			         coalesce(l.snippet, s.snippet) AS snippet,
			         coalesce(l.jcode, s.jcode) AS jcode,
			         coalesce(l.jname, s.jname) AS jname,
			         coalesce(l.lex_score, 0) * 0.4 + coalesce(s.sem_score, 0) * 0.6 AS score,
			         CASE
			           WHEN l.chunk_id IS NOT NULL AND s.chunk_id IS NOT NULL THEN 'fused'
			           WHEN s.chunk_id IS NOT NULL THEN 'vector'
			           ELSE 'fts'
			         END AS match_type
			  FROM lexical l
			  FULL OUTER JOIN semantic s USING (chunk_id)
			)
			SELECT * FROM combined ORDER BY score DESC LIMIT $${paramIdx}`;

    params.push(limit);

    const res = await pool.query(hybridQuery, params);
    const hits = res.rows.map(formatHit);
    return {
      hits,
      results: hits,
      total: res.rowCount ?? 0,
      meta: {
        retrievalMethod: 'postgres_fts_ts_rank_weighted_linear_fusion',
        lexicalMethod: 'postgres_fts_ts_rank',
        semanticMethod: 'pgvector_cosine',
        weights: { lexical: 0.4, semantic: 0.6 },
      },
    };
  } else {
    // Lexical only: prefer ParadeDB BM25 on idx_legal_chunks_pgsearch_bm25, fall back to FTS.
    const bm25Query = buildLegalChunkBm25Query(q);
    if (bm25Query) {
      const bm25Params = [bm25Query, ...params.slice(1), limit];
      const bm25LexQuery = `
			SELECT lc.id AS chunk_id, ln.id AS node_id, ln.document_id,
			       ld.title, ld.corpus_type, ld.source_type, ld.is_official, ld.official_url,
			       ln.heading, ln.citation_label, ln.node_path, ln.node_type,
			       lc.page_start, lc.page_end,
			       paradedb.score(lc.id) AS score,
			       lc.chunk_text AS snippet,
			       j.code AS jcode, j.name AS jname,
			       'bm25' AS match_type
			FROM legal_chunks lc
			JOIN legal_nodes ln ON ln.id = lc.legal_node_id
			JOIN library_documents ld ON ld.id = ln.document_id
			LEFT JOIN jurisdictions j ON j.id = ld.jurisdiction_id
			WHERE lc.id @@@ paradedb.parse($1)
			${whereClause}
			ORDER BY score DESC
			LIMIT $${paramIdx}`;
      try {
        const res = await pool.query(bm25LexQuery, bm25Params);
        const hits = res.rows.map(formatHit);
        return {
          hits,
          results: hits,
          total: res.rowCount ?? 0,
          meta: { source: 'inline-sql', retrievalMethod: 'paradedb_bm25_legal_chunks', lexicalMethod: 'paradedb_bm25', semanticMethod: null },
        };
      } catch (err) {
        console.warn('[library/search] BM25 lexical failed, falling back to FTS:', err instanceof Error ? err.message : err);
      }
    }

    // Lexical fallback (Postgres FTS on legal_nodes.tsv)
    params.push(limit);
    const lexQuery = `
			SELECT lc.id AS chunk_id, ln.id AS node_id, ln.document_id,
			       ld.title, ld.corpus_type, ld.source_type, ld.is_official, ld.official_url,
			       ln.heading, ln.citation_label, ln.node_path, ln.node_type,
			       lc.page_start, lc.page_end,
			       ts_rank(ln.tsv, plainto_tsquery('english', $1)) AS score,
			       lc.chunk_text AS snippet,
			       j.code AS jcode, j.name AS jname,
			       'fts' AS match_type
			FROM legal_chunks lc
			JOIN legal_nodes ln ON ln.id = lc.legal_node_id
			JOIN library_documents ld ON ld.id = ln.document_id
			LEFT JOIN jurisdictions j ON j.id = ld.jurisdiction_id
			WHERE ln.tsv @@ plainto_tsquery('english', $1)
			${whereClause}
			ORDER BY score DESC
			LIMIT $${paramIdx}`;

    const res = await pool.query(lexQuery, params);
    const hits = res.rows.map(formatHit);
    return {
      hits,
      results: hits,
      total: res.rowCount ?? 0,
      meta: { source: 'inline-sql', retrievalMethod: 'postgres_fts_ts_rank', lexicalMethod: 'postgres_fts_ts_rank', semanticMethod: null },
    };
  }
}

export const GET: RequestHandler = async ({ url, locals }) => {
  if (!locals.user?.id) return json({ hits: [], results: [], total: 0, meta: { retrievalMethod: 'not_run', reason: 'unauthorized' } }, { status: 401 });

  const parsed = librarySearchSchema.safeParse({
    q: url.searchParams.get('q')?.trim() ?? '',
    jurisdiction: url.searchParams.get('jurisdiction'),
    corpusType: url.searchParams.get('corpusType'),
    documentId: url.searchParams.get('documentId'),
    limit: url.searchParams.get('limit') ?? undefined,
  });
  if (!parsed.success) return json({ hits: [], results: [], total: 0, meta: { retrievalMethod: 'not_run', reason: 'invalid_request' } });

  const { q, jurisdiction, corpusType, documentId, limit } = parsed.data;
  const result = await doSearch({ q, jurisdiction, corpusType, documentId, limit, userId: locals.user.id });
  const status = 'reason' in result.meta && result.meta.reason === 'document_not_visible' ? 404 : 200;
  return json(result, { status, headers: cacheControl.short });
};

export const POST: RequestHandler = async ({ request, locals }) => {
  if (!locals.user?.id) return json({ hits: [], results: [], total: 0, meta: { retrievalMethod: 'not_run', reason: 'unauthorized' } }, { status: 401 });

  let body: unknown;
  try { body = await request.json(); } catch { return json({ hits: [], results: [], total: 0, meta: { retrievalMethod: 'not_run', reason: 'invalid_json' } }); }

  const parsed = postBodySchema.safeParse(body);
  if (!parsed.success) return json({ hits: [], results: [], total: 0, meta: { retrievalMethod: 'not_run', reason: 'invalid_request' } });

  const { query: q, jurisdiction, corpusType, documentId, limit } = parsed.data;
  const result = await doSearch({ q, jurisdiction, corpusType, documentId, limit, userId: locals.user.id });
  const status = 'reason' in result.meta && result.meta.reason === 'document_not_visible' ? 404 : 200;
  return json(result, { status, headers: cacheControl.short });
};

/** Format a row from the Go search service response */
function formatGoHit(hit: Record<string, unknown>) {
	return {
		chunkId:      hit.chunkId,
		documentId:   hit.documentId,
		nodeId:       hit.nodeId,
		title:        hit.title,
		citation:     hit.citationLabel,
		heading:      hit.heading,
		nodePath:     hit.nodePath,
		nodeType:     hit.nodeType,
		snippet:      hit.snippet,
		score:        Number(hit.score ?? 0),
		sourceType:   hit.sourceType,
		isOfficial:   hit.isOfficial,
		officialUrl:  hit.officialUrl,
		pageStart:    hit.pageStart,
		pageEnd:      hit.pageEnd,
		jurisdiction: { code: hit.jurisdictionCode, name: hit.jurisdictionName },
		corpusType:   hit.corpusType,
		matchType:    hit.matchType,
	};
}

/** Format a row from the inline SQL fallback */
function formatHit(row: Record<string, unknown>) {
	const snippet = (row.snippet as string) ?? '';
	return {
		chunkId:      row.chunk_id,
		documentId:   row.document_id,
		nodeId:       row.node_id,
		title:        row.title,
		citation:     row.citation_label,
		heading:      row.heading,
		nodePath:     row.node_path,
		nodeType:     row.node_type,
		snippet:      snippet.length > 400 ? snippet.slice(0, 400) + '…' : snippet,
		score:        Number(row.score ?? 0),
		sourceType:   row.source_type,
		isOfficial:   row.is_official,
		officialUrl:  row.official_url,
		pageStart:    row.page_start,
		pageEnd:      row.page_end,
		jurisdiction: { code: row.jcode, name: row.jname },
		corpusType:   row.corpus_type,
		matchType:    (row.match_type as string) ?? 'fts',
	};
}
