/**
 * POST /api/analytics/qlora-dataset
 *
 * Distills high-quality RAG/ACE interactions into QLoRA training examples.
 *
 * Selection gate:
 *   - top_rerank_score >= minRerankScore (default 0.80)
 *   - response self-eval score >= minResponseScore (default 0.80)
 *   - not already captured in qlora_examples for this query_hash
 *
 * For each qualifying row in rag_query_log:
 *   1. Pull top chunk_hit_log hits for that query_hash
 *   2. Fetch cluster narrative from Redis (CouchDB fallback)
 *   3. Re-fetch the LLM response from inference_log (CouchDB)
 *   4. Format as instruction + context + response
 *   5. INSERT INTO qlora_examples
 *
 * GET /api/analytics/qlora-dataset
 *   Returns dataset stats + last 10 examples.
 *
 * GET /api/analytics/qlora-dataset?export=jsonl
 *   Streams JSONL export in Alpaca format (for trl/transformers QLoRA training).
 *
 * Auth: requires locals.user
 */
import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { z } from 'zod';
import { pool } from '$lib/server/db/client';
import { generateClusterSummary } from '$lib/server/indexer/cluster-summary.js';
import { rabbitmq } from '$lib/server/queue/rabbitmq-manager-fixed.js';
import { LLM_MODEL_ID } from '$lib/server/llm/runtime-contract.js';
import { resolveCouchDbConfigV1 } from '$lib/server/config/couchdb-config.js';

// ── Schema ─────────────────────────────────────────────────────────────────

const bodySchema = z.object({
  minRerankScore: z.number().min(0).max(1).default(0.8),
  minResponseScore: z.number().min(0).max(1).default(0.8),
  limit: z.number().int().min(1).max(500).default(100),
  representationId: z.enum(['semantic_768', 'semantic_768_eg2_trt_rtx_v1']),
  modelRevision: z.string().min(1).nullable(),
  dryRun: z.boolean().default(false),
  background: z.boolean().default(false), // true → publish to qlora.distill queue and return immediately
}).superRefine((value, ctx) => {
  if (value.representationId === 'semantic_768_eg2_trt_rtx_v1' && !value.modelRevision) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['modelRevision'], message: 'EG2 modelRevision is required' });
  }
});

async function hasRepresentationAnalyticsSchema(): Promise<boolean> {
  try {
    const result = await pool.query<{ required_columns: number }>(
      `SELECT COUNT(*)::int AS required_columns
       FROM information_schema.columns
       WHERE table_schema = 'public'
         AND ( (table_name = 'chunk_hit_log' AND column_name IN ('representation_id', 'model_revision'))
            OR (table_name = 'rag_query_log' AND column_name IN ('representation_id', 'model_revision'))
            OR (table_name = 'qlora_examples' AND column_name IN ('representation_id', 'model_revision')) )`
    );
    return result.rows[0]?.required_columns === 6;
  } catch {
    return false;
  }
}

// No canonical persisted validation-receipt reader currently exists.
function hasPersistedValidationReceiptOwnerV1(): boolean {
	return false;
}

// ── Alpaca format helper ───────────────────────────────────────────────────

interface AlpacaExample {
  instruction: string;
  input: string; // retrieved context chunks
  output: string; // LLM response
  metadata: {
    quality_tier: string;
    avg_rerank_score: number | null;
    gpu_clusters: number[];
    som_clusters: number[];
    pipeline_hits: Record<string, number>;
    created_at: string;
    representation_id: string | null;
    model_revision: string | null;
  };
}

function toAlpacaFormat(row: {
  instruction: string;
  context_chunks: unknown;
  graph_summary: string | null;
  response: string;
  quality_tier: string;
  avg_rerank_score: number | null;
  gpu_clusters: unknown;
  som_clusters: unknown;
  pipeline_hits: unknown;
  created_at: string;
  representation_id: string | null;
  model_revision: string | null;
}): AlpacaExample {
  const chunks = (Array.isArray(row.context_chunks) ? row.context_chunks : []) as Array<{
    content?: string;
    filePath?: string;
    score?: number;
  }>;

  const contextText = [
    row.graph_summary ? `## Cluster Summary\n${row.graph_summary}\n` : '',
    chunks.length
      ? `## Retrieved Context\n${chunks
          .map(
            (c, i) =>
              `### Chunk ${i + 1}${c.filePath ? ` (${c.filePath})` : ''}\n${c.content ?? ''}`
          )
          .join('\n\n')}`
      : '',
  ]
    .filter(Boolean)
    .join('\n');

  const clusters = Array.isArray(row.gpu_clusters) ? (row.gpu_clusters as number[]) : [];
  const somClusters = Array.isArray(row.som_clusters) ? (row.som_clusters as number[]) : [];

  const hits =
    typeof row.pipeline_hits === 'object' && row.pipeline_hits !== null
      ? (row.pipeline_hits as Record<string, number>)
      : {};

  return {
    instruction: row.instruction,
    input: contextText,
    output: row.response,
    metadata: {
      quality_tier: row.quality_tier,
      avg_rerank_score: row.avg_rerank_score,
      gpu_clusters: clusters,
      som_clusters: somClusters,
      pipeline_hits: hits,
      created_at: row.created_at,
      representation_id: row.representation_id,
      model_revision: row.model_revision,
    },
  };
}

// ── POST — run distillation job ────────────────────────────────────────────

export const POST: RequestHandler = async ({ request, locals }) => {
	if (!locals.user?.id) return json({ error: 'Unauthorized' }, { status: 401 });

	const raw = await request.json().catch(() => ({}));
  const parsed = bodySchema.safeParse(raw);
	if (!parsed.success) return json({ error: 'Invalid request', details: parsed.error.flatten() }, { status: 400 });
	const { minRerankScore, minResponseScore, limit, representationId, modelRevision, dryRun, background } = parsed.data;
	if (!dryRun && !hasPersistedValidationReceiptOwnerV1()) {
		return json({
			error: 'QLORA_PERSISTED_VALIDATION_RECEIPT_REQUIRED',
			message: 'Durable QLoRA example writes are disabled until an immutable validation-receipt owner is implemented and verified.',
			writesPerformed: false,
		}, { status: 409 });
	}
	if (!(await hasRepresentationAnalyticsSchema())) {
		return json({ error: 'Representation analytics migration is not applied' }, { status: 503 });
	}

  // Background mode: publish to qlora.distill queue and return immediately
  if (background && !dryRun) {
    const queued = await rabbitmq
	      .publishQLoRADistill({ minRerankScore, minResponseScore, limit, representationId, modelRevision })
      .catch(() => false);
    return json({ queued, background: true });
  }

  // 1. Find qualifying query_log rows not yet in qlora_examples
  const candidatesResult = await pool
    .query<{
      query: string;
      query_hash: string;
      top_rerank_score: number | null;
      entity_statutes: unknown;
      entity_cases: unknown;
      created_at: string;
      representation_id: string | null;
      model_revision: string | null;
    }>(
	      `SELECT ql.query, ql.query_hash, ql.top_rerank_score,
			        ql.entity_statutes, ql.entity_cases, ql.created_at::text,
			        ql.representation_id, ql.model_revision
		 FROM   rag_query_log ql
		 WHERE  ql.top_rerank_score >= $1
		   AND  ql.representation_id = $3
		   AND  ql.model_revision IS NOT DISTINCT FROM $4
		   AND  NOT EXISTS (
		     SELECT 1 FROM qlora_examples qe
		     WHERE qe.query_hash = ql.query_hash
		       AND qe.representation_id = ql.representation_id
		       AND qe.model_revision IS NOT DISTINCT FROM ql.model_revision
		   )
		 ORDER  BY ql.top_rerank_score DESC
		 LIMIT  $2`,
	      [minRerankScore, limit, representationId, modelRevision]
    )
    .catch(() => ({
      rows: [] as Array<{
        query: string;
        query_hash: string;
        top_rerank_score: number | null;
        entity_statutes: unknown;
        entity_cases: unknown;
        created_at: string;
        representation_id: string | null;
        model_revision: string | null;
      }>,
    }));

  const candidates = candidatesResult.rows;

  if (dryRun) {
    return json({ dryRun: true, candidates: candidates.length });
  }

  let inserted = 0;
  const skipped: string[] = [];

  for (const row of candidates) {
    try {
      // 2. Pull top chunk hits for this query
      const hitsResult = await pool
        .query<{
          chunk_id: string;
          relative_path: string;
          gpu_cluster: number | null;
          som_cluster: number | null;
          pipeline: string;
          score: number;
          rerank_score: number | null;
          representation_id: string | null;
          model_revision: string | null;
        }>(
	          `SELECT chunk_id, relative_path, gpu_cluster, som_cluster, pipeline,
				        score, rerank_score, representation_id, model_revision
				 FROM   chunk_hit_log
				 WHERE  query_hash = $1
				   AND  representation_id = $2
				   AND  model_revision IS NOT DISTINCT FROM $3
				 ORDER  BY COALESCE(rerank_score, score) DESC
				 LIMIT  10`,
	          [row.query_hash, row.representation_id, row.model_revision]
        )
        .catch(() => ({
          rows: [] as Array<{
            chunk_id: string;
            relative_path: string;
            gpu_cluster: number | null;
            som_cluster: number | null;
            pipeline: string;
            score: number;
            rerank_score: number | null;
            representation_id: string | null;
            model_revision: string | null;
          }>,
        }));

      const hits = hitsResult.rows;

      if (hits.length === 0) {
        skipped.push(row.query_hash);
        continue;
      }

      // 3. Fetch cluster narrative (Redis hit → cached; miss → generate + cache for 6h)
      const topCluster = hits.find((h) => h.gpu_cluster != null)?.gpu_cluster;
      let graphSummary: string | null = null;
      if (topCluster != null) {
        const csResult = await generateClusterSummary(topCluster).catch(() => ({ ok: false as const, reason: 'exception' }));
        if (csResult.ok) graphSummary = csResult.summary.summary ?? csResult.summary.purpose ?? null;
      }

      // 4. Fetch LLM response from inference_log (CouchDB) — best-effort
      // NOTE: logInference() stores TypeScript camelCase keys directly (queryHash, not query_hash).
      //       response + self_eval_score live under the nested 'metadata' key, not top-level.
      let llmResponse = '';
      try {
        const couchDb = resolveCouchDbConfigV1(process.env);

        const couchRes = await fetch(`${couchDb.baseUrl}/inference_log/_find`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: couchDb.authorization },
          body: JSON.stringify({
            selector: { queryHash: row.query_hash },   // camelCase — matches InferenceLogEntry
            sort:     [{ timestamp: 'desc' }],         // 'timestamp' is what BufferedEntry stores
            limit:    1,
          }),
          signal: AbortSignal.timeout(5_000),
        });
        if (couchRes.ok) {
          const data = (await couchRes.json()) as {
            docs?: Array<{ metadata?: { response?: string; self_eval_score?: number | null } }>;
          };
          const meta = data.docs?.[0]?.metadata;
          if (meta?.response && (meta.self_eval_score ?? 0) >= minResponseScore) {
            llmResponse = meta.response;
          }
        }
      } catch {
        /* non-fatal */
      }

      if (!llmResponse) {
        skipped.push(row.query_hash);
        continue;
      }

      // 5. Compute quality tier
      const avgRerank = hits.reduce((s, h) => s + (h.rerank_score ?? h.score), 0) / hits.length;
      const tier = avgRerank >= 0.9 ? 'gold' : avgRerank >= 0.8 ? 'silver' : 'bronze';

      const clusterIds = [
        ...new Set(hits.map((h) => h.gpu_cluster).filter((c): c is number => c != null)),
      ];
      const somClusterIds = [
        ...new Set(hits.map((h) => h.som_cluster).filter((c): c is number => c != null)),
      ];
      const pipelineHits = hits.reduce<Record<string, number>>((acc, h) => {
        acc[h.pipeline] = (acc[h.pipeline] ?? 0) + 1;
        return acc;
      }, {});

      const contextChunks = hits.map((h) => ({
        id: h.chunk_id,
        filePath: h.relative_path,
        pipeline: h.pipeline,
        score: h.score,
        rerankScore: h.rerank_score,
        // content omitted here — fetched from Qdrant/pgvector in training scripts
      }));

      // Deterministic 80/10/10 split stratified by quality_tier.
      // Uses last 2 hex chars of query_hash → 0-255. Frozen by ON CONFLICT DO NOTHING.
      const splitByte = parseInt(row.query_hash.slice(-2), 16);
      const datasetSplit = splitByte < 204 ? 'train' : splitByte < 230 ? 'eval' : 'test';

      // 6. Insert into qlora_examples
      await pool.query(
        `INSERT INTO qlora_examples
				   (query, query_hash, instruction, context_chunks, graph_summary,
				    response, response_score, pipeline_hits, gpu_clusters, som_clusters, avg_rerank_score,
				    entity_tags, quality_tier, model_version, dataset_split, representation_id, model_revision)
				 VALUES
				   ($1, $2, $3, $4::jsonb, $5, $6, $7, $8::jsonb, $9::jsonb, $10::jsonb, $11,
				    $12::jsonb, $13, $14, $15, $16, $17)
				 ON CONFLICT DO NOTHING`,
        [
          row.query,
          row.query_hash,
          row.query.trim(), // instruction
          JSON.stringify(contextChunks), // context_chunks
          graphSummary, // graph_summary
          llmResponse, // response
          avgRerank, // response_score
          JSON.stringify(pipelineHits), // pipeline_hits
          JSON.stringify(clusterIds), // gpu_clusters
          JSON.stringify(somClusterIds), // som_clusters
          avgRerank, // avg_rerank_score
          JSON.stringify([
            ...((row.entity_statutes as string[]) ?? []),
            ...((row.entity_cases as string[]) ?? []),
          ]),
          tier, // quality_tier
          process.env.OLLAMA_MODEL ?? LLM_MODEL_ID,
          datasetSplit, // dataset_split — frozen on first insert
          row.representation_id,
          row.model_revision,
        ]
      );

      inserted++;
    } catch (err) {
      console.warn('[qlora-dataset] Failed to insert example:', err);
      skipped.push(row.query_hash);
    }
  }

  // Invalidate QLoRA boost set so retrieval picks up new high-quality chunks
  if (inserted > 0) {
    import('$lib/server/retrieval/qlora-boost.js')
      .then(({ invalidateQloraBoostSet }) => invalidateQloraBoostSet())
      .catch(() => {});
    // Invalidate research cache so /api/analytics/research-topics rebuilds with new examples
    import('$lib/server/analytics/research-cache.js')
      .then(({ invalidateResearchIndex }) => invalidateResearchIndex())
      .catch(() => {});
  }

	return json({
    candidates: candidates.length,
    inserted,
    skipped: skipped.length,
    dryRun: false,
  });
};

// ── GET — stats + export ───────────────────────────────────────────────────

export const GET: RequestHandler = async ({ locals, url }) => {
  if (!locals.user?.id) return json({ error: 'Unauthorized' }, { status: 401 });

  const exportFormat = url.searchParams.get('export');

  // JSONL export for QLoRA training — hydrates chunk content from pgvector
  if (exportFormat === 'jsonl') {
	    if (!hasPersistedValidationReceiptOwnerV1()) return json({
      error: 'QLORA_PERSISTED_VALIDATION_RECEIPT_REQUIRED',
      message: 'Training export is disabled until examples are admitted by an immutable persisted validation receipt.',
      writesPerformed: false,
    }, { status: 409 });

    const split = url.searchParams.get('split') ?? 'train';
    const hydrate = url.searchParams.get('hydrate') !== 'false'; // default true
    const representationId = url.searchParams.get('representationId');
    const modelRevision = url.searchParams.get('modelRevision');
    if (representationId !== 'semantic_768' && representationId !== 'semantic_768_eg2_trt_rtx_v1') {
      return json({ error: 'representationId must name a supported representation' }, { status: 400 });
    }
    if (representationId === 'semantic_768_eg2_trt_rtx_v1' && !modelRevision) {
      return json({ error: 'modelRevision is required for EG2 export' }, { status: 400 });
    }
    if (!(await hasRepresentationAnalyticsSchema())) {
      return json({ error: 'Representation analytics migration is not applied' }, { status: 503 });
    }

    const rowsResult = await pool
      .query<{
        instruction: string;
        context_chunks: unknown;
        graph_summary: string | null;
        response: string;
        quality_tier: string;
        avg_rerank_score: number | null;
        gpu_clusters: unknown;
        som_clusters: unknown;
        pipeline_hits: unknown;
        created_at: string;
        representation_id: string | null;
        model_revision: string | null;
      }>(
	      `SELECT instruction, context_chunks, graph_summary, response,
			        quality_tier, avg_rerank_score, gpu_clusters, som_clusters, pipeline_hits,
			        created_at::text, representation_id, model_revision
			 FROM   qlora_examples
			 WHERE  dataset_split = $1
			   AND  representation_id = $2
			   AND  model_revision IS NOT DISTINCT FROM $3
			 ORDER  BY response_score DESC`,
	      [split, representationId, modelRevision]
      )
      .catch(() => ({
        rows: [] as Array<{
          instruction: string;
          context_chunks: unknown;
          graph_summary: string | null;
          response: string;
          quality_tier: string;
          avg_rerank_score: number | null;
          gpu_clusters: unknown;
          som_clusters: unknown;
          pipeline_hits: unknown;
          created_at: string;
          representation_id: string | null;
          model_revision: string | null;
        }>,
      }));

    const rows = rowsResult.rows;

    // Hydrate chunk content from pgvector mirror (codebase_chunk_index)
    // Groups all chunk IDs across all rows into one batched query
    if (hydrate && rows.length > 0) {
      const allChunkIds = new Set<string>();
      for (const row of rows) {
        const chunks = Array.isArray(row.context_chunks) ? row.context_chunks : [];
        for (const c of chunks as Array<{ id?: string }>) {
          if (c.id) allChunkIds.add(c.id);
        }
      }

      // Batch fetch content from pgvector mirror
      const contentMap = new Map<string, string>();
      if (allChunkIds.size > 0) {
        const ids = [...allChunkIds].slice(0, 1000); // safety cap
        const contentResult = await pool
          .query<{ qdrant_id: string; content: string }>(
            `SELECT qdrant_id, content
					 FROM   codebase_chunk_index
					 WHERE  qdrant_id = ANY($1::text[])`,
            [ids]
          )
          .catch(() => ({ rows: [] as Array<{ qdrant_id: string; content: string }> }));

        for (const r of contentResult.rows) {
          contentMap.set(r.qdrant_id, r.content);
        }

        // Never hydrate from an unrelated Qdrant collection: unresolved IDs stay unhydrated.
      }

      // Inject content back into context_chunks
      for (const row of rows) {
        const chunks = Array.isArray(row.context_chunks) ? row.context_chunks : [];
        (row as Record<string, unknown>).context_chunks = (chunks as Array<{ id?: string }>).map(
          (c) => ({
            ...c,
            content: c.id && contentMap.has(c.id) ? contentMap.get(c.id) : undefined,
          })
        );
      }
    }

    const body = rows.map((r) => JSON.stringify(toAlpacaFormat(r))).join('\n');
    return new Response(body, {
      headers: {
        'Content-Type': 'application/x-ndjson',
        'Content-Disposition': `attachment; filename="qlora_${split}_${Date.now()}.jsonl"`,
      },
    });
  }

  // ── research_summaries export for topological summary fine-tuning ──────────
  if (exportFormat === 'summaries') {
    const minScore = parseFloat(url.searchParams.get('minScore') ?? '0.7');
    const curatedOnly = url.searchParams.get('curated') === 'true';
    const limit = Math.min(5000, parseInt(url.searchParams.get('limit') ?? '1000', 10));

    const conditions = [`summary IS NOT NULL`, `relevance_score >= $1`];
    const params: unknown[] = [minScore];
    if (curatedOnly) { conditions.push(`saved_citation_id IS NOT NULL`); }

    type SummaryRow = {
      id: string; query: string; title: string | null; url: string | null;
      summary: string; entity_tags: string[]; pipeline: string; source: string;
      relevance_score: number; saved_citation_id: string | null; created_at: string;
    };

    const rsResult = await pool
      .query<SummaryRow>(
        `SELECT id, query, title, url, summary, entity_tags, pipeline, source,
                relevance_score::real, saved_citation_id, created_at::text
         FROM   research_summaries
         WHERE  ${conditions.join(' AND ')}
         ORDER  BY saved_citation_id IS NOT NULL DESC, relevance_score DESC
         LIMIT  $${params.length + 1}`,
        [...params, limit]
      )
      .catch(() => ({ rows: [] as SummaryRow[] }));

    const lines = rsResult.rows.map((r) => {
      const qualityTier = r.saved_citation_id ? 'curated' : r.relevance_score >= 0.85 ? 'high' : 'medium';
      return JSON.stringify({
        instruction: 'Summarize the legal significance of this research result for the given query.',
        input: `Query: ${r.query}\n\nSource: ${r.title ?? 'Unknown'}\nURL: ${r.url ?? ''}`,
        output: r.summary,
        metadata: {
          id: r.id, source: r.source, pipeline: r.pipeline,
          relevance_score: r.relevance_score, entity_tags: r.entity_tags,
          quality_tier: qualityTier, curated: !!r.saved_citation_id, created_at: r.created_at,
        },
      });
    });

    return new Response(lines.join('\n'), {
      headers: {
        'Content-Type': 'application/x-ndjson',
        'Content-Disposition': `attachment; filename="research_summaries_${Date.now()}.jsonl"`,
        'X-Record-Count': String(lines.length),
      },
    });
  }

  // Stats + preview
  const [statsResult, recentResult] = await Promise.all([
    pool
      .query<{ quality_tier: string; cnt: number; avg_score: number }>(
        `SELECT quality_tier, COUNT(*)::int AS cnt, AVG(response_score)::real AS avg_score
			 FROM   qlora_examples GROUP BY quality_tier ORDER BY quality_tier`
      )
      .catch(() => ({
        rows: [] as Array<{ quality_tier: string; cnt: number; avg_score: number }>,
      })),
    pool
      .query<{
        instruction: string;
        quality_tier: string;
        avg_rerank_score: number | null;
        created_at: string;
      }>(
        `SELECT instruction, quality_tier, avg_rerank_score, created_at::text
			 FROM   qlora_examples ORDER BY created_at DESC LIMIT 10`
      )
      .catch(() => ({
        rows: [] as Array<{
          instruction: string;
          quality_tier: string;
          avg_rerank_score: number | null;
          created_at: string;
        }>,
      })),
  ]);

  return json({ stats: statsResult.rows, recent: recentResult.rows });
};
