/**
 * POST /api/evidence/search
 *
 * RAG + KAG + DAG pipeline — graph-hop semantic evidence retrieval:
 *
 *   RAG (Retrieval-Augmented Generation):
 *     1. Check Redis/memory cache by query hash
 *     2. On miss: embed query (gRPC → Ollama fallback) → dual search (pgvector + Qdrant ANN)
 *     3. Legal-aware rerank: cosine 75% + shared citations 15% + jurisdiction/section 10%
 *     4. Section graph-hop: pull sibling chunks from same section
 *
 *   KAG (Knowledge-Augmented Generation):
 *     5. Traverse yorha_evidence_connections graph to find related evidence nodes
 *     6. Score graph neighbors by connection strength + AI confidence
 *
 *   DAG (Document-Augmented Generation):
 *     7. For top hits, retrieve full document context from MinIO/evidence table
 *     8. Resolve citation cross-references across documents
 *
 *   Cache final ContextBundle[] in Redis (30min TTL)
 *   Return coherent context bundles (not isolated snippets)
 */
import { createHash } from 'node:crypto';
import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { db } from '$lib/server/db/client';
import { sql } from 'drizzle-orm';
import { qdrant } from '$lib/server/vector/qdrant-manager.js';
import { createEvidenceEmbeddingProducer } from '$lib/server/evidence/evidence-embedding-producer.js';
import { EVIDENCE_EMBEDDING_TYPE } from '$lib/server/evidence/evidence-embedding-contract.js';
import { buildEvidenceFtsQueryV1 } from '$lib/server/evidence/evidence-search-query-v1.js';
import { traceEmbedding } from '$lib/server/observability/langfuse.js';
import { getVectorCache, setVectorCache } from '$lib/server/vector-cache.js';
import { ENV } from '$lib/server/env.server.js';
import { searchEvidenceViaGrpc, searchEvidenceViaHttp } from '$lib/server/grpc/retrieval-client.js';
import type { VectorSearchResult, VectorSearchOptions } from '$lib/server/db/pgvector-utils.js';
import { productionLogger } from '$lib/server/production-logger.js';
import { legalPageRank } from '$lib/server/retrieval/legal-pagerank.js';
import { CitationGraph } from '$lib/server/retrieval/citation-graph.js';
import { recordSearchQuery, recordChunkHits } from '$lib/server/analytics/search-analytics.js';
import { getAuthorizedCase } from '$lib/server/case-access.js';
import { resolveEvidenceTextEmbeddingLaneV1 } from '$lib/server/evidence/process-evidence-document-v1.js';
import { embedEvidenceTextViaEg2WorkerV1 } from '$lib/server/evidence/eg2-onnx-worker-client.js';
import { EMBEDDINGGEMMA2_ONNX_TEXT_RECIPES_V1 } from '$lib/server/evidence/embeddinggemma2-text-recipe-v1.js';
import { EVIDENCE_MULTIMODAL_EMBEDDING_TYPE_V1 } from '$lib/server/evidence/evidence-multimodal-vector-persistence-v1.js';
import { z } from 'zod';

const evidenceSearchSchema = z.object({
  query: z.string().min(1, 'query is required').max(5000),
  caseId: z.string().uuid().optional(),
  limit: z.number().int().min(1).max(100).optional().default(10),
  expandSections: z.boolean().optional().default(true),
  jurisdiction: z.string().max(200).optional(),
  useLegalPageRank: z.boolean().optional().default(false),
  sectionTypes: z
    .array(
      z.enum([
        'facts',
        'issues',
        'reasoning',
        'holding',
        'citations',
        'parties',
        'motions',
        'bibliography',
        'procedural_history',
        'sentencing',
        'judgment',
      ])
    )
    .max(11)
    .optional(),
});

const OLLAMA_URL = ENV.OLLAMA_BASE_URL;

/** Extract rows from db.execute() result — handles both {rows: [...]} and raw array formats */
/** Extract rows from db.execute() results (may be array or { rows: [...] } depending on driver) */
function extractRows(result: unknown): Record<string, any>[] {
  if (Array.isArray(result)) return result;
  if (result && typeof result === 'object' && 'rows' in result) return (result as { rows: Record<string, any>[] }).rows;
  return [];
}

/** SHA-256 hex digest (truncated to 16 chars for cache key brevity). */
function sha256(input: string): string {
  return createHash('sha256').update(input).digest('hex').slice(0, 16);
}

/**
 * Build a session-scoped cache key that prevents cross-user leakage
 * and distinguishes different filter combinations.
 */
function buildEvidenceSearchCacheKey(args: {
  userId: string | null;
  query: string;
  filters: Record<string, unknown>;
  limit: number;
  version?: string;
}): string {
  const payload = JSON.stringify({
    v: args.version ?? 'v1',
    u: args.userId ?? 'anon',
    q: args.query,
    f: args.filters,
    n: args.limit,
  });
  return `evidence:search:${sha256(payload)}`;
}

interface SearchResult {
  evidenceId: string;
  chunkIndex: number;
  content: string;
  score: number;
  metadata: Record<string, unknown>;
  rerank?: {
    cosine: number;
    sharedCitations: number;
    jurisdictionMatch: number;
    sectionProximity: number;
    finalScore: number;
  };
}

interface GraphNeighbor {
  nodeId: string;
  title: string;
  evidenceType: string;
  connectionType: string;
  strength: number;
  confidence: number;
  aiReasoning?: string;
}

interface DocumentContext {
  evidenceId: string;
  fileName: string;
  fileType: string;
  description: string;
  aiSummary?: string;
  aiTags?: unknown;
  keyEntities?: unknown;
}

interface ContextBundle {
  hit: SearchResult;
  siblings: SearchResult[];
  sectionPath: string[];
  heading: string;
  citations: string[];
  graphNeighbors: GraphNeighbor[];
  documentContext?: DocumentContext;
}

export const POST: RequestHandler = async ({ request, locals }) => {
  try {
    const raw = await request.json();
    const parsed = evidenceSearchSchema.safeParse(raw);
    if (!parsed.success) {
      return json({ error: parsed.error.issues[0]?.message ?? 'Invalid input' }, { status: 400 });
    }
    const {
      query,
      caseId,
      limit,
      expandSections,
      jurisdiction,
      useLegalPageRank: useLPR,
      sectionTypes,
    } = parsed.data;

    const start = performance.now();
    const actorId = Number(locals.user?.id);
    if (!Number.isSafeInteger(actorId) || actorId <= 0) {
      return json({ error: 'Authentication required' }, { status: 401 });
    }
    const userId = String(actorId);
    if (caseId && !(await getAuthorizedCase(caseId, actorId))) {
      return json({ error: 'Case not found or access denied' }, { status: 404 });
    }

    // Record in Search Intelligence hot-query ring (fire-and-forget)
    recordSearchQuery({ query, pipeline: 'rag', cacheHit: false, userId: userId ?? undefined });

    // Must match the lane uploads index with, or new evidence is invisible to search.
    const lane = resolveEvidenceTextEmbeddingLaneV1();
    // The external retrieval services do not read the EmbeddingGemma 2 vectors.
    const useRemote = Boolean(caseId) && lane === 'semantic_768_v1';

    // ── gRPC fast-path: delegate to RetrievalService if available ────
    const grpcResult = useRemote && caseId ? await searchEvidenceViaGrpc({
      query,
      caseId,
      limit,
      expandSections,
      jurisdiction,
    }) : null;
    if (grpcResult) {
      console.log(
        `[Evidence Search] gRPC hit for "${query.slice(0, 40)}..." (${grpcResult.timing.totalMs}ms)`
      );
      return json(grpcResult);
    }
    // gRPC unavailable or disabled — try HTTP REST fast-path
    const httpResult = useRemote && caseId ? await searchEvidenceViaHttp({ query, caseId, limit, jurisdiction }) : null;
    if (httpResult) {
      console.log(
        `[Evidence Search] HTTP hit for "${query.slice(0, 40)}..." (${httpResult.timing.totalMs}ms)`
      );
      return json(httpResult);
    }
    // HTTP unavailable or disabled — fall through to inline pipeline

    // ── Cache check: session-scoped key (user + filters + query) ─────
    const cacheKey = buildEvidenceSearchCacheKey({
      version: `v3-actor-case-scope:${lane}`,
      userId,
      query,
      filters: { caseId, jurisdiction, expandSections, sectionTypes },
      limit,
    });
    const cacheOpts = { limit, metric: 'cosine' };
    const { entry: cached, source: cacheSource } = await getVectorCache(cacheKey, cacheOpts);

    if (cached) {
      const totalMs = Math.round(performance.now() - start);
      console.log(
        `[Evidence Search] Cache ${cacheSource} hit for "${query.slice(0, 40)}..." (${totalMs}ms)`
      );
      return json({
        ...(cached.results[0] as Record<string, unknown>),
        timing: { ...(cached.metadata as Record<string, unknown>), totalMs, cacheSource },
      });
    }

    // ── Cache miss: full pipeline ────────────────────────────────────

    // 1. Embed the query
    const queryEmbedding = await embedQuery(query, lane);
    if (!queryEmbedding) {
      return json({ error: 'Failed to generate query embedding' }, { status: 500 });
    }
    const embedMs = performance.now() - start;

    // 2. Hybrid search: Qdrant + pgvector + PostgreSQL FTS merged via this route's RRF.
    const searchStart = performance.now();
    const fetchLimit = Math.min(limit * 3, 50); // over-fetch for rerank headroom
    const rawHits = await hybridSearch(queryEmbedding, query, caseId, actorId, fetchLimit, sectionTypes);
    const searchMs = performance.now() - searchStart;


    if (rawHits.length === 0) {
      return json({
        results: [],
        bundles: [],
        timing: {
          embedMs: Math.round(embedMs),
          searchMs: Math.round(searchMs),
          totalMs: Math.round(performance.now() - start),
        },
      });
    }

    // 3. Legal-aware rerank: cosine 75% + citations 15% + jurisdiction/section 10%
    const rerankStart = performance.now();
    let reranked = rerankEvidence(rawHits, query, jurisdiction);

    // 3b. Optional Legal PageRank: 40% vector + 30% citation + 20% court + 10% recency
    //      Now uses CitationGraph for iterative PageRank authority scoring
    if (useLPR) {
      const lprItems = reranked.map((h) => ({
        id: h.evidenceId,
        score: h.score,
        metadata: h.metadata as Record<string, unknown>,
        content: h.content,
      }));

      // Build citation graph + run PageRank for authority scoring
      const citationGraph = new CitationGraph();
      citationGraph.buildFromItems(lprItems);
      const iterations = citationGraph.runPageRank();

      const ranked = legalPageRank(lprItems, undefined, citationGraph);
      reranked = ranked.map((r) => {
        const orig = reranked.find((h) => h.evidenceId === r.id);
        return {
          ...(orig ?? reranked[0]),
          score: r.score,
          rerank: {
            ...(orig ?? reranked[0]).rerank!,
            finalScore: r.score,
            legalPageRank: r.legalRank,
          },
        };
      }) as typeof reranked;

      if (citationGraph.size > 0) {
        console.log(
          `[Evidence Search] CitationGraph: ${citationGraph.size} nodes, ${citationGraph.edgeCount} edges, ${iterations} PageRank iterations`
        );
      }
    }

    const hits = reranked.slice(0, limit);
    const rerankMs = performance.now() - rerankStart;

    // 4. Graph-hop: expand each hit to its section siblings
    let bundles: ContextBundle[] = [];
    let hopMs = 0;
    if (expandSections) {
      const hopStart = performance.now();
      bundles = await expandToSections(hits, caseId);
      hopMs = performance.now() - hopStart;
    }

    // 5. KAG: traverse evidence graph for related nodes
    let kagMs = 0;
    if (bundles.length > 0 && caseId) {
      const kagStart = performance.now();
      await enrichWithGraphNeighbors(bundles, caseId);
      kagMs = performance.now() - kagStart;
    }

    // 6. DAG: attach parent document context
    let dagMs = 0;
    if (bundles.length > 0) {
      const dagStart = performance.now();
      await enrichWithDocumentContext(bundles);
      dagMs = performance.now() - dagStart;
    }

    const timing = {
      embedMs: Math.round(embedMs),
      searchMs: Math.round(searchMs),
      rerankMs: Math.round(rerankMs),
      hopMs: Math.round(hopMs),
      kagMs: Math.round(kagMs),
      dagMs: Math.round(dagMs),
      totalMs: Math.round(performance.now() - start),
    };

    const response = { results: hits, bundles, timing };

    recordChunkHits(
      hits.map((h) => ({
        id:           `${h.evidenceId}:${h.chunkIndex}`,
        score:        h.score,
        rerankScore:  h.rerank?.finalScore,
        relativePath: typeof h.metadata?.file_path === 'string' ? h.metadata.file_path as string : undefined,
      })),
      query,
      'rag',
      { userId: userId ?? undefined, caseId: caseId ?? undefined },
    );

    // Cache the full response — fire-and-forget
    setVectorCache(
      cacheKey,
      [response],
      {
        searchTime: timing.totalMs,
        totalResults: hits.length,
        model: 'embeddinggemma:latest',
        distanceMetric: 'cosine',
      },
      cacheOpts
    ).catch(() => {
      /* non-critical */
    });

    return json(response);
  } catch (err) {
    console.error('[Evidence Search] Error:', err);
    return json({ results: [], bundles: [], timing: { embedMs: 0, searchMs: 0, rerankMs: 0, hopMs: 0, kagMs: 0, dagMs: 0, totalMs: 0 } });
  }
}

// ── Legal-aware reranking ────────────────────────────────────────────────

/**
 * Rerank evidence search results with legal-domain signals.
 * Weights: 75% cosine + 15% shared citations + 10% jurisdiction/section.
 * When jurisdiction is provided, the 10% slot favors jurisdiction matches.
 * When absent, it favors deeper section paths (more specific chunks).
 */
function rerankEvidence(
  hits: SearchResult[],
  query: string,
  jurisdiction?: string
): SearchResult[] {
  const queryCitations = extractQueryCitations(query);
  const jLower = jurisdiction?.toLowerCase();

  return hits
    .map((hit) => {
      const cosine = hit.score;

      // Citation overlap: how many of the hit's citations match query-mentioned refs
      const hitCitations: string[] = (hit.metadata?.citations as string[]) ?? [];
      let sharedCitations = 0;
      if (queryCitations.length > 0 && hitCitations.length > 0) {
        for (const hc of hitCitations) {
          const hcLower = hc.toLowerCase();
          for (const qc of queryCitations) {
            if (hcLower.includes(qc)) {
              sharedCitations++;
              break;
            }
          }
        }
      }

      // Section proximity: deeper sections (more specific) get a small boost
      const sectionPath: string[] = (hit.metadata?.sectionPath as string[]) ?? [];
      const sectionProximity = Math.min(sectionPath.length / 5, 1);

      // Jurisdiction match: if provided, boost chunks from same jurisdiction
      let jurisdictionMatch = 0;
      if (jLower) {
        const hitJurisdiction = String(hit.metadata?.jurisdiction ?? '').toLowerCase();
        const hitContent = hit.content.toLowerCase();
        if (hitJurisdiction && hitJurisdiction.includes(jLower)) {
          jurisdictionMatch = 1;
        } else if (hitContent.includes(jLower)) {
          jurisdictionMatch = 0.5; // partial: jurisdiction mentioned in text
        }
      }

      // 10% slot: jurisdiction match when available, else section proximity
      const contextSignal = jLower ? jurisdictionMatch : sectionProximity;
      const finalScore =
        0.75 * cosine + (0.15 * Math.min(sharedCitations, 3)) / 3 + 0.1 * contextSignal;

      return {
        ...hit,
        score: finalScore,
        rerank: { cosine, sharedCitations, jurisdictionMatch, sectionProximity, finalScore },
      };
    })
    .sort((a, b) => b.score - a.score);
}

/**
 * Extract citation-like fragments from the query string for overlap scoring.
 */
function extractQueryCitations(query: string): string[] {
  const citations: string[] = [];
  const sectionRefs = query.match(/§\s*\d+[\w.-]*/g);
  if (sectionRefs) citations.push(...sectionRefs.map((s) => s.toLowerCase()));
  const uscRefs = query.match(/\d+\s+U\.?S\.?C\.?\s*§?\s*\d+/gi);
  if (uscRefs) citations.push(...uscRefs.map((s) => s.toLowerCase()));
  const artSecRefs = query.match(/(?:article|section|art\.?|sec\.?)\s+[IVXLCDM\d]+/gi);
  if (artSecRefs) citations.push(...artSecRefs.map((s) => s.toLowerCase()));
  return citations;
}

// ── Embedding (uses unified facade with cache + dedup) ───────────────────

// The query is embedded by the same model family the lane indexes with; vectors from the two lanes are never
// compared. An unreachable lane returns null (reported as a failure by the caller), never another model's vector.
const produceEvidenceEmbedding = createEvidenceEmbeddingProducer(ENV.EMBEDDING_STRICT_BASE_URL ?? 'http://127.0.0.1:8081');

type QueryEmbedding =
	| { lane: 'semantic_768_v1'; vector: number[] }
	| { lane: 'embeddinggemma2_onnx'; vector: number[]; model: string; documentRevision: string };

async function embedQuery(text: string, lane: QueryEmbedding['lane']): Promise<QueryEmbedding | null> {
  try {
    if (lane === 'semantic_768_v1') {
      const vector = await traceEmbedding(text, 'embeddinggemma:strict-llama', async () => (await produceEvidenceEmbedding(text)).vector);
      return { lane, vector };
    }
    const result = await embedEvidenceTextViaEg2WorkerV1({
      text,
      kind: 'query',
      modelDir: ENV.ATLAS_EMBEDDINGGEMMA2_ONNX_MODEL_DIR,
    });
    // A non-default token cap adds the same suffix to query and document revisions.
    const suffix = result.preprocessingRevision.slice(EMBEDDINGGEMMA2_ONNX_TEXT_RECIPES_V1.query.revision.length);
    return {
      lane,
      vector: result.embedding,
      model: result.model,
      documentRevision: `${EMBEDDINGGEMMA2_ONNX_TEXT_RECIPES_V1.document.revision}${suffix}`,
    };
  } catch (err) {
    console.error(`[Evidence Search] ${lane} embedding lane unavailable:`, err);
    return null;
  }
}

// ── Dual search: Qdrant ANN + pgvector ───────────────────────────────────

async function hybridSearch(
	embedding: QueryEmbedding,
	query: string,
	caseId: string | undefined,
	actorId: number,
	limit: number,
	sectionTypes?: string[]
): Promise<SearchResult[]> {
	const [pgResults, qdrantResults, ftsResults] = await Promise.all([
		embedding.lane === 'embeddinggemma2_onnx'
			? searchMultimodalVectors(embedding, caseId, actorId, limit, sectionTypes)
			: searchPgvector(embedding.vector, caseId, actorId, limit, sectionTypes),
		caseId && embedding.lane === 'semantic_768_v1' ? searchQdrant(embedding.vector, caseId, limit, sectionTypes).catch((err) => {
			console.warn('[Evidence Search] Qdrant unavailable, using pgvector/PostgreSQL FTS only:', err instanceof Error ? err.message : err);
			return [] as SearchResult[];
		}) : Promise.resolve([] as SearchResult[]),
		searchPostgresFts(query, caseId, actorId, limit),
	]);

	// Reciprocal Rank Fusion (RRF)
	const k = 60;
	const scoreMap = new Map<string, { hit: SearchResult; score: number }>();

	const applyRRF = (results: SearchResult[], weight = 1.0) => {
		results.forEach((hit, index) => {
			const id = `${hit.evidenceId}:${hit.chunkIndex}`;
			const current = scoreMap.get(id) || { hit, score: 0 };
			current.score += weight * (1 / (k + index + 1));
			scoreMap.set(id, current);
		});
	};

	// pgvector and Qdrant run the same query vector: two executors of ONE semantic lane.
	// Each document votes once, at its best position in either list (PostgreSQL hit preferred).
	const semantic = new Map<string, { hit: SearchResult; index: number }>();
	for (const results of [pgResults, qdrantResults]) {
		results.forEach((hit, index) => {
			const id = `${hit.evidenceId}:${hit.chunkIndex}`;
			const best = semantic.get(id);
			if (!best) semantic.set(id, { hit, index });
			else if (index < best.index) best.index = index;
		});
	}
	for (const [id, { hit, index }] of semantic) {
		scoreMap.set(id, { hit, score: 1 / (k + index + 1) });
	}
	applyRRF(ftsResults, 0.8);     // Existing lexical weight; executor is PostgreSQL FTS.

	return Array.from(scoreMap.values())
		.sort((a, b) => b.score - a.score)
		.slice(0, limit)
		.map(item => ({
			...item.hit,
			score: item.score, // Use RRF score
			metadata: {
				...item.hit.metadata,
				rrfScore: item.score
			}
		}));
}

async function searchPostgresFts(
	query: string,
	caseId: string | undefined,
	actorId: number,
	limit: number
): Promise<SearchResult[]> {
	// PostgreSQL full-text search using ts_rank_cd on the evidence table.
	const sqlQuery = buildEvidenceFtsQueryV1({ caseId, actorId, query, limit });

	const result = await db.execute(sqlQuery);
	const rows = extractRows(result);

	return rows.map((row) => ({
		evidenceId: row.id,
		chunkIndex: 0, // FTS result is document-level in this implementation.
		content: row.description || row.summary || row.title,
		score: parseFloat(row.rank) || 0,
		metadata: {
			fileName: row.fileName || row.title,
			title: row.title,
			searchType: 'postgres_fts'
		},
	}));
}


async function searchQdrant(
	embedding: number[],
	caseId: string | undefined,
	limit: number,
	sectionTypes?: string[]
): Promise<SearchResult[]> {
	// Use section-filtered search when sectionTypes provided
	const { results } = sectionTypes?.length
		? await qdrant.sectionFilteredSearch({
			query: '',
			queryEmbedding: embedding,
			sectionTypes,
			caseId,
			limit,
			scoreThreshold: 0.3,
		})
		: await qdrant.hybridSearch({
			query: '',
			queryEmbedding: embedding,
			collection: 'evidence',
			filters: caseId ? { case_id: caseId } : undefined,
			limit,
			scoreThreshold: 0.3,
		});

	return results.map((r) => {
		const p = (r.payload ?? {}) as Record<string, unknown>;
		return {
			evidenceId: (p.evidence_id as string) ?? '',
			chunkIndex: (p.chunk_index as number) ?? 0,
			content: (p.content_preview as string) ?? '',
			score: r.score ?? 0,
			metadata: {
				sectionPath: (p.section_path as string[]) ?? [],
				heading: (p.heading as string) ?? '',
				citations: (p.citations as string[]) ?? [],
				fileName: (p.file_name as string) ?? '',
				tokenCount: (p.token_count as number) ?? 0,
				extractionMethod: (p.extraction_method as string) ?? '',
				jurisdiction: (p.jurisdiction as string) ?? '',
				sectionType: (p.section_type as string) ?? null,
			},
		};
	});
}

// ── pgvector search ──────────────────────────────────────────────────────

async function searchPgvector(
	embedding: number[],
	caseId: string | undefined,
	actorId: number,
	limit: number,
	sectionTypes?: string[]
): Promise<SearchResult[]> {
  const vectorStr = `[${embedding.join(',')}]`;

  // Build optional section-type filter (Zod-validated enums)
  const sectionFilter = sectionTypes?.length
    ? sql` AND ev.metadata->>'sectionType' IN (${sql.join(
        sectionTypes.map((t) => sql`${t}`),
        sql`, `
      )})`
    : sql``;

	const scope = caseId
		? sql`e.case_id = ${caseId}`
		: sql`((e.case_id IS NULL AND (e.user_id = ${actorId} OR e.uploaded_by = ${actorId})) OR c.user_id = ${actorId} OR c.assigned_attorney = ${actorId})`;

	const query = sql`
			SELECT ev.evidence_id, ev.chunk_index, ev.content, ev.metadata,
				1 - (ev.embedding <=> ${vectorStr}::vector) AS score
			FROM evidence_vectors ev
			JOIN evidence e ON e.id = ev.evidence_id
			LEFT JOIN cases c ON c.id = e.case_id
			WHERE ${scope}
				AND e.deleted_at IS NULL
				AND ev.embedding_type = ${EVIDENCE_EMBEDDING_TYPE}${sectionFilter}
			ORDER BY ev.embedding <=> ${vectorStr}::vector
			LIMIT ${limit}
		`;

  const result = await db.execute(query);
  const rows = extractRows(result);

  return rows.map((row) => ({
    evidenceId: row.evidence_id,
    chunkIndex: row.chunk_index,
    content: row.content,
    score: parseFloat(row.score) || 0,
    metadata: typeof row.metadata === 'string' ? JSON.parse(row.metadata) : (row.metadata ?? {}),
  }));
}

// ── EmbeddingGemma 2 document chunks (what uploads write) ────────────────

async function searchMultimodalVectors(
  embedding: Extract<QueryEmbedding, { lane: 'embeddinggemma2_onnx' }>,
  caseId: string | undefined,
  actorId: number,
  limit: number,
  sectionTypes?: string[]
): Promise<SearchResult[]> {
  const vectorStr = `[${embedding.vector.join(',')}]`;
  const sectionFilter = sectionTypes?.length
    ? sql` AND mv.metadata->>'sectionType' IN (${sql.join(
        sectionTypes.map((t) => sql`${t}`),
        sql`, `
      )})`
    : sql``;
  const scope = caseId
    ? sql`e.case_id = ${caseId}`
    : sql`((e.case_id IS NULL AND (e.user_id = ${actorId} OR e.uploaded_by = ${actorId})) OR c.user_id = ${actorId} OR c.assigned_attorney = ${actorId})`;

  const result = await db.execute(sql`
    SELECT mv.evidence_id, mv.source_locator, mv.source_revision, mv.metadata,
      1 - (mv.embedding <=> ${vectorStr}::vector) AS score
    FROM evidence_multimodal_vectors mv
    JOIN evidence e ON e.id = mv.evidence_id
    LEFT JOIN cases c ON c.id = e.case_id
    WHERE ${scope}
      AND e.deleted_at IS NULL
      AND mv.modality = 'document_chunk'
      AND mv.representation_id = ${EVIDENCE_MULTIMODAL_EMBEDDING_TYPE_V1}
      AND mv.model = ${embedding.model}
      AND mv.preprocessing_revision = ${embedding.documentRevision}${sectionFilter}
    ORDER BY mv.embedding <=> ${vectorStr}::vector
    LIMIT ${limit}
  `);

  return extractRows(result).map((row) => {
    const m = typeof row.metadata === 'string' ? JSON.parse(row.metadata) : (row.metadata ?? {});
    const locator = typeof row.source_locator === 'string' ? JSON.parse(row.source_locator) : (row.source_locator ?? {});
    return {
      evidenceId: row.evidence_id,
      chunkIndex: Number(locator.chunkIndex ?? 0),
      content: typeof m.content === 'string' ? m.content : '',
      score: parseFloat(row.score) || 0,
      metadata: {
        sectionPath: m.sectionPath ?? [],
        heading: m.heading ?? '',
        sectionType: m.sectionType ?? null,
        citations: m.citations ?? [],
        jurisdiction: m.jurisdiction ?? '',
        fileName: m.fileName ?? '',
        tokenCount: m.tokenCount ?? 0,
        extractionMethod: m.extractionMethod ?? '',
        sourceRevision: row.source_revision,
        searchType: 'evidence_multimodal_vectors',
      },
    };
  });
}

// ── Graph hop expansion ──────────────────────────────────────────────────

async function expandToSections(
	hits: SearchResult[],
	caseId: string | undefined
): Promise<ContextBundle[]> {
	const bundles: ContextBundle[] = [];
	const seenSections = new Set<string>();

	for (const hit of hits) {
		const sectionPath: string[] = (hit.metadata?.sectionPath as string[]) ?? [];
		const heading: string = (hit.metadata?.heading as string) ?? '';
		const sectionKey = sectionPath.join(' > ') || `chunk-${hit.chunkIndex}`;

		if (seenSections.has(sectionKey)) continue;
		seenSections.add(sectionKey);

		let siblings: SearchResult[] = [];

		if (sectionPath.length > 0) {
			const sectionPathJson = JSON.stringify(sectionPath);
			const jsonbFilter = JSON.stringify({ sectionPath: sectionPath });
			const siblingQuery = caseId
        ? sql`
					SELECT ev.evidence_id, ev.chunk_index, ev.content, ev.metadata
					FROM evidence_vectors ev
					JOIN evidence e ON e.id = ev.evidence_id
					WHERE ev.evidence_id = ${hit.evidenceId}
					AND e.case_id = ${caseId}
					AND ev.metadata->>'sectionPath' IS NOT NULL
					AND ev.metadata @> ${jsonbFilter}::jsonb
					AND ev.chunk_index != ${hit.chunkIndex}
					ORDER BY ev.chunk_index
					LIMIT 10
				`
        : sql`
					SELECT evidence_id, chunk_index, content, metadata
					FROM evidence_vectors
					WHERE evidence_id = ${hit.evidenceId}
					AND metadata->>'sectionPath' IS NOT NULL
					AND metadata @> ${jsonbFilter}::jsonb
					AND chunk_index != ${hit.chunkIndex}
					ORDER BY chunk_index
					LIMIT 10
				`;
			const siblingResult = await db.execute(siblingQuery);

			const sibRows = extractRows(siblingResult);
			siblings = sibRows.map((row) => ({
				evidenceId: row.evidence_id,
				chunkIndex: row.chunk_index,
				content: row.content,
				score: 0,
				metadata: typeof row.metadata === 'string' ? JSON.parse(row.metadata) : (row.metadata ?? {}),
			}));
		}

		const allCitations = [
			...((hit.metadata?.citations as string[]) ?? []),
			...siblings.flatMap(s => (s.metadata?.citations as string[]) ?? []),
		];
		const uniqueCitations = [...new Set(allCitations)];

		bundles.push({
			hit,
			siblings,
			sectionPath,
			heading,
			citations: uniqueCitations,
			graphNeighbors: [],
		});
	}

	return bundles;
}

// ── KAG: Knowledge Graph traversal ───────────────────────────────────────

async function enrichWithGraphNeighbors(
	bundles: ContextBundle[],
	caseId: string
): Promise<void> {
	const evidenceIds = [...new Set(bundles.map(b => b.hit.evidenceId))];
	if (evidenceIds.length === 0) return;

	try {
		const idParams = evidenceIds.map((id) => sql`${id}`);
    const idTuple = sql`(${sql.join(idParams, sql`, `)})`;

		// Split OR into two queries for sargability — avoids BitmapOr / Seq Scan.
		// id::text cast prevents PK index usage, so we query file_path and id separately.
		const [byPath, byId] = await Promise.all([
      db.execute(sql`
				SELECT n.id AS node_id, n.title, n.evidence_type, n.file_path
				FROM yorha_evidence_nodes n
				WHERE n.case_id = ${caseId}
				AND n.status = 'active'
				AND n.file_path IN ${idTuple}
			`),
      db.execute(sql`
				SELECT n.id AS node_id, n.title, n.evidence_type, n.file_path
				FROM yorha_evidence_nodes n
				WHERE n.case_id = ${caseId}
				AND n.status = 'active'
				AND n.id IN ${idTuple}
			`),
    ]);

		const pathRows = extractRows(byPath);
		const idRows = extractRows(byId);
		// Deduplicate by node_id
		const nodeMap = new Map<string, Record<string, unknown>>();
		for (const row of [...pathRows, ...idRows]) {
			nodeMap.set(row.node_id, row);
		}
		const nodeRows = [...nodeMap.values()];
		if (nodeRows.length === 0) return;

		const nodeIds = nodeRows.map((r) => r.node_id as string);
		const nodeIdTuple = sql`(${sql.join(
      nodeIds.map((id) => sql`${id}`),
      sql`, `
    )})`;

		// 1-hop graph traversal — UNION ALL pattern for sargable index joins.
		// Each branch hits its composite index directly instead of CASE expression.
		const connResult = await db.execute(sql`
			(
				SELECT c.source_node_id, c.target_node_id, c.connection_type,
					c.strength, c.confidence_score, c.ai_reasoning,
					tn.id AS neighbor_id, tn.title AS neighbor_title,
					tn.evidence_type AS neighbor_type
				FROM yorha_evidence_connections c
				JOIN yorha_evidence_nodes tn ON tn.id = c.target_node_id
				WHERE c.case_id = ${caseId}
				AND c.source_node_id IN ${nodeIdTuple}
			)
			UNION ALL
			(
				SELECT c.source_node_id, c.target_node_id, c.connection_type,
					c.strength, c.confidence_score, c.ai_reasoning,
					tn.id AS neighbor_id, tn.title AS neighbor_title,
					tn.evidence_type AS neighbor_type
				FROM yorha_evidence_connections c
				JOIN yorha_evidence_nodes tn ON tn.id = c.source_node_id
				WHERE c.case_id = ${caseId}
				AND c.target_node_id IN ${nodeIdTuple}
			)
			ORDER BY strength DESC, confidence_score DESC
			LIMIT 20
		`);
		const connRows = extractRows(connResult);

		const neighborMap = new Map<string, GraphNeighbor[]>();
		for (const row of connRows) {
			const sourceIsOurs = nodeIds.includes(row.source_node_id);
			const ourNodeId = sourceIsOurs ? row.source_node_id : row.target_node_id;

			const neighbors = neighborMap.get(ourNodeId) ?? [];
			neighbors.push({
				nodeId: row.neighbor_id,
				title: row.neighbor_title ?? '',
				evidenceType: row.neighbor_type ?? '',
				connectionType: row.connection_type,
				strength: row.strength ?? 50,
				confidence: row.confidence_score ?? 0,
				aiReasoning: row.ai_reasoning ?? undefined,
			});
			neighborMap.set(ourNodeId, neighbors);
		}

		for (const bundle of bundles) {
			const matchingNode = nodeRows.find((n) =>
				n.file_path === bundle.hit.evidenceId || n.node_id === bundle.hit.evidenceId
			);
			if (matchingNode) {
				bundle.graphNeighbors = neighborMap.get(matchingNode.node_id as string) ?? [];
			}
		}
	} catch (err) {
		console.warn('[Evidence Search] KAG graph traversal failed (non-fatal):', err);
	}
}

// ── DAG: Document-level context ──────────────────────────────────────────

async function enrichWithDocumentContext(bundles: ContextBundle[]): Promise<void> {
	const evidenceIds = [...new Set(bundles.map(b => b.hit.evidenceId))];
	if (evidenceIds.length === 0) return;

	try {
		const idTuple = sql`(${sql.join(
      evidenceIds.map((id) => sql`${id}`),
      sql`, `
    )})`;
		const result = await db.execute(sql`
			SELECT id, title, kind, ai_summary, description
			FROM evidence
			WHERE id IN ${idTuple}
		`);
		const rows = extractRows(result);

		const docMap = new Map<string, DocumentContext>();
		for (const row of rows) {
			docMap.set(row.id, {
				evidenceId: row.id,
				fileName: row.title ?? '',
				fileType: row.kind ?? '',
				description: row.description ?? row.ai_summary ?? '',
			});
		}

		// Enrich with yorha node data (has ai_summary, ai_tags, key_entities)
		const yorhaResult = await db.execute(sql`
			SELECT n.file_path, n.ai_summary, n.ai_tags, n.key_entities, n.file_type
			FROM yorha_evidence_nodes n
			WHERE n.file_path IN ${idTuple}
			OR n.id::text IN ${idTuple}
		`);
		const yorhaRows = extractRows(yorhaResult);
		for (const row of yorhaRows) {
			const evId = row.file_path ?? row.id;
			const existing = docMap.get(evId);
			if (existing) {
				existing.aiSummary = row.ai_summary ?? undefined;
				existing.aiTags = row.ai_tags ?? undefined;
				existing.keyEntities = row.key_entities ?? undefined;
				if (!existing.fileType && row.file_type) existing.fileType = row.file_type;
			}
		}

		for (const bundle of bundles) {
			bundle.documentContext = docMap.get(bundle.hit.evidenceId);
		}
	} catch (err) {
		console.warn('[Evidence Search] DAG document context failed (non-fatal):', err);
	}
}
