/**
 * Admin Atlas Registry Search
 *
 * Unified search over code_features with multi-signal ranking:
 * - BM25 (PostgreSQL)
 * - Qdrant semantic search (if embeddings available)
 * - PageRank authority score
 * - Static tags matching
 * - Freshness boost
 *
 * GET /api/admin/atlas/registry/search?q=query&limit=10&offset=0
 * POST /api/admin/atlas/registry/search { query, limit, offset, filters }
 */

import type { RequestHandler } from '@sveltejs/kit';
import { db } from '$lib/server/db/client.js';
import { atlasFeatureMap as codeFeatures } from '$lib/server/db/schema/atlas-feature-map.js';
import { eq, like, gt, desc, sql, and } from 'drizzle-orm';
import { requireAdmin } from '$lib/server/auth-utils.js';
import { z } from 'zod';

const searchRequestSchema = z.object({
  query: z.string().min(1).max(500),
  limit: z.number().int().min(1).max(100).optional().default(10),
  offset: z.number().int().min(0).optional().default(0),
  filters: z.object({
    domain_class: z.string().optional(),
    ontology_label: z.string().optional(),
    kind: z.string().optional()
  }).optional()
});

type SearchRequest = z.infer<typeof searchRequestSchema>;

interface SearchResult {
  feature_id: string;
  source_ref: string;
  symbol: string;
  kind: string;
  domain_class?: string;
  static_tags?: string[];
  page_rank_score?: number;
  summary?: string;
  score: number;
  rank: number;
  signal_values: {
    bm25: null;
    qdrant_semantic: null;
    turbovec_rerank: null;
    page_rank: number;
    ast_static_tags: number;
    freshness: number;
  };
}

interface SearchResponse {
  results: SearchResult[];
  page: {
    limit: number;
    offset: number;
    total: number;
  };
  ranking: {
    bm25: number;
    qdrant_semantic: number;
    turbovec_rerank: number;
    page_rank: number;
    ast_static_tags: number;
    freshness: number;
  };
  ranking_mode: 'postgres_ilike_pagerank_only';
  signals_available: {
    bm25: false;
    qdrant_semantic: false;
    turbovec_rerank: false;
    page_rank: true;
    ast_static_tags: true;
    freshness: true;
  };
  canonical_authority: false;
}

const RANKING_WEIGHTS: SearchResponse['ranking'] = {
  bm25: 0,
  qdrant_semantic: 0,
  turbovec_rerank: 0,
  page_rank: 0.5,
  ast_static_tags: 0.3,
  freshness: 0.2
};

const SIGNALS_AVAILABLE: SearchResponse['signals_available'] = {
  bm25: false,
  qdrant_semantic: false,
  turbovec_rerank: false,
  page_rank: true,
  ast_static_tags: true,
  freshness: true
};

async function performSearch(req: SearchRequest): Promise<{ results: SearchResult[]; total: number }> {
  const limit = req.limit || 10;
  const offset = req.offset || 0;
  const query = req.query || '';

  try {
    // Build query conditions
    const conditions = [];

    // Text search: match symbol or summary
    if (query.length > 0) {
      conditions.push(
        sql`(symbol ILIKE ${`%${query}%`} OR summary ILIKE ${`%${query}%`} OR source_ref ILIKE ${`%${query}%`})`
      );
    }

    // Filters
    if (req.filters?.domain_class) {
      conditions.push(sql`COALESCE(${codeFeatures.metadata}->>'domain_class', '') = ${req.filters.domain_class}`);
    }
    if (req.filters?.ontology_label) {
      conditions.push(sql`COALESCE(${codeFeatures.metadata}->>'ontology_label', '') = ${req.filters.ontology_label}`);
    }
    if (req.filters?.kind) {
      conditions.push(sql`COALESCE(${codeFeatures.metadata}->>'kind', '') = ${req.filters.kind}`);
    }

    // Count total before limit/offset
    const countResult = await db
      .select({ count: sql<number>`count(*)` })
      .from(codeFeatures)
      .where(conditions.length > 0 ? and(...conditions) : undefined);

    const total = Number(countResult[0]?.count || 0);

    // Fetch results
    const rows = await db
      .select({
        feature_id: codeFeatures.featureId,
        source_ref: codeFeatures.sourceRef,
        symbol: codeFeatures.featureLabel,
        kind: sql<string>`COALESCE(${codeFeatures.metadata}->>'kind', 'feature')`.as('kind'),
        domain_class: sql<string | undefined>`NULLIF(${codeFeatures.metadata}->>'domain_class', '')`.as('domain_class'),
        static_tags: sql<string[]>`COALESCE(${codeFeatures.metadata}->'static_tags', '[]'::jsonb)::text[]`.as('static_tags'),
        page_rank_score: sql<number>`COALESCE(NULLIF(${codeFeatures.pagerank}, '')::real, 0)`.as('page_rank_score'),
        summary: codeFeatures.summary,
        created_at: codeFeatures.updatedAt
      })
      .from(codeFeatures)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(
        // Primary sort: page rank (authority)
        desc(sql`COALESCE(NULLIF(${codeFeatures.pagerank}, '')::real, 0)`),
        // Secondary sort: freshness
        desc(codeFeatures.updatedAt)
      )
      .limit(limit)
      .offset(offset);

    // Score ONLY over actually measured signals; unavailable lanes stay null (never fake 0.8 or 0).
    const results: SearchResult[] = rows.map((row, index) => {
      const pageRankScore = row.page_rank_score || 0;
      const astTagScore = row.static_tags?.length ? 0.5 : 0;
      const freshnessScore = row.created_at
        ? 1 - Math.min(Date.now() - row.created_at.getTime(), 30 * 24 * 60 * 60 * 1000) / (30 * 24 * 60 * 60 * 1000)
        : 0;

      const blendedScore =
        RANKING_WEIGHTS.page_rank * pageRankScore +
        RANKING_WEIGHTS.ast_static_tags * astTagScore +
        RANKING_WEIGHTS.freshness * freshnessScore;

      return {
        feature_id: row.feature_id,
        source_ref: row.source_ref,
        symbol: row.symbol,
        kind: row.kind,
        domain_class: row.domain_class,
        static_tags: row.static_tags,
        page_rank_score: row.page_rank_score,
        summary: row.summary,
        score: blendedScore,
        rank: index + offset + 1,
        signal_values: {
          bm25: null,
          qdrant_semantic: null,
          turbovec_rerank: null,
          page_rank: pageRankScore,
          ast_static_tags: astTagScore,
          freshness: freshnessScore
        }
      };
    });

    return { results, total };
  } catch (err) {
    console.error('Search error:', err);
    return { results: [], total: 0 };
  }
}

export const GET: RequestHandler = async (event) => {
  requireAdmin(event);
  const { url } = event;
  const query = url.searchParams.get('q') || '';
  const limit = parseInt(url.searchParams.get('limit') || '10');
  const offset = parseInt(url.searchParams.get('offset') || '0');

  const req: SearchRequest = { query, limit, offset };

  const { results, total } = await performSearch(req);

  const response: SearchResponse = {
    results,
    page: { limit, offset, total },
    ranking: RANKING_WEIGHTS,
    ranking_mode: 'postgres_ilike_pagerank_only',
    signals_available: SIGNALS_AVAILABLE,
    canonical_authority: false
  };

  return new Response(JSON.stringify(response), {
    headers: { 'Content-Type': 'application/json' },
    status: 200
  });
};

export const POST: RequestHandler = async (event) => {
  requireAdmin(event);
  try {
    const body = await event.request.json().catch(() => ({}));
    const parsed = searchRequestSchema.safeParse(body);

    if (!parsed.success) {
      return new Response(
        JSON.stringify({ error: 'Invalid request', issues: parsed.error.issues }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const { results, total } = await performSearch(parsed.data);

    const response: SearchResponse = {
      results,
      page: { limit: parsed.data.limit, offset: parsed.data.offset, total },
      ranking: RANKING_WEIGHTS,
      ranking_mode: 'postgres_ilike_pagerank_only',
      signals_available: SIGNALS_AVAILABLE,
      canonical_authority: false
    };

    return new Response(JSON.stringify(response), {
      headers: { 'Content-Type': 'application/json' },
      status: 200
    });
  } catch (err) {
    return new Response(
      JSON.stringify({ error: err instanceof Error ? err.message : 'Unknown error' }),
      { status: 400, headers: { 'Content-Type': 'application/json' } }
    );
  }
};
