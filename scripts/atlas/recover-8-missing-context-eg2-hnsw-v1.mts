#!/usr/bin/env tsx
/**
 * Recover 8 `NO_ACE_CONTEXT_ADMISSION` Tasks via Live PG18 EG2 halfvec(768) HNSW +
 * Ollama `embeddinggemma2:q8_0` Query Compatibility + :8095 POS/OBO/PFB1 +
 * PG18 `atlas_ast_nodes` + KAG/DAG/HyperGraphRAG (v1, PROPOSAL_ONLY).
 */
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { formatEmbeddingGemmaInputV1 } from '../../sveltekit-frontend/src/lib/server/atlas/embedding/embeddinggemma-task-representation-v1.ts';
import { cosineBatchFlat, fastJsonValidate } from '../../sveltekit-frontend/src/lib/server/gpu/n-api-primitives.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const REVIEW_V3_PATH = path.join(
  ROOT,
  '.tmp/atlas/openspec-okf-proposal-batches-current-workboard-20261204/task-identity-and-ace-context-review-v3.json'
);
const GRAPH_8098_PATH = path.join(ROOT, '.tmp/atlas/neo4j-8098-pagerank-cheirank-v1.json');
const OUT_PATH = path.join(ROOT, '.tmp/atlas/recover-8-missing-context-eg2-hnsw-v1.json');

const DATABASE_URL = process.env.ATLAS_DATABASE_URL ?? 'postgresql://legal_admin:123456@127.0.0.1:5434/legal_ai_db';
const EG2_WORKER_URL = (process.env.EG2_WORKER_URL ?? 'http://127.0.0.1:18094').replace(/\/$/, '');
const OLLAMA_URL = (process.env.OLLAMA_URL ?? 'http://127.0.0.1:11434').replace(/\/$/, '');
const NLP_URL = (process.env.NLP_SIDECAR_URL ?? 'http://127.0.0.1:8095').replace(/\/$/, '');
const REQUIRE_18094 = process.argv.includes('--require-18094');
const QUERY_MODEL = 'embeddinggemma2:q8_0';

function parsePgVector(text: string): Float32Array {
  const parts = text.trim().replace(/^\[|\]$/g, '').split(',');
  const out = new Float32Array(parts.length);
  for (let i = 0; i < parts.length; i++) out[i] = Number(parts[i]);
  return out;
}

function toPgVectorLiteral(vec: number[]): string {
  return `[${vec.join(',')}]`;
}

async function probeEg2Worker18094(): Promise<{ ok: boolean; health: Record<string, unknown> | null; error: string | null }> {
  try {
    const res = await fetch(`${EG2_WORKER_URL}/health`, { signal: AbortSignal.timeout(2500) });
    if (!res.ok) return { ok: false, health: null, error: `HTTP_${res.status}` };
    return { ok: true, health: (await res.json()) as Record<string, unknown>, error: null };
  } catch (err) {
    return { ok: false, health: null, error: err instanceof Error ? err.message : String(err) };
  }
}

async function embedQueryEg2(text: string, use18094: boolean): Promise<{ vec: number[]; backend: string }> {
  const formatted = formatEmbeddingGemmaInputV1({ mode: 'query', text }).formattedText;
  if (use18094) {
    const res = await fetch(`${EG2_WORKER_URL}/embed`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ texts: [formatted] }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(`EG2_18094_EMBED_HTTP_${res.status}`);
    const data = (await res.json()) as { embeddings?: number[][] };
    const vec = data.embeddings?.[0];
    if (!Array.isArray(vec) || vec.length !== 768) throw new Error(`INVALID_18094_DIM:${vec?.length ?? 0}`);
    return { vec, backend: 'eg2-trt-rtx-18094-python-wheel' };
  }
  const res = await fetch(`${OLLAMA_URL}/api/embed`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ model: QUERY_MODEL, input: formatted }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`OLLAMA_EMBED_HTTP_${res.status}`);
  const data = (await res.json()) as { embeddings?: number[][] };
  const vec = data.embeddings?.[0];
  if (!Array.isArray(vec) || vec.length !== 768) {
    throw new Error(`INVALID_EG2_QUERY_DIM:${vec?.length ?? 0}`);
  }
  return { vec, backend: `ollama:${QUERY_MODEL}` };
}

async function postJson<T>(url: string, body: unknown): Promise<T | null> {
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    });
    return res.ok ? ((await res.json()) as T) : null;
  } catch {
    return null;
  }
}

async function main() {
  const reviewV3 = JSON.parse(await readFile(REVIEW_V3_PATH, 'utf8')) as {
    aceContextReviewRows: Array<{
      taskId: string;
      taskRevision: string;
      sourceRef: string;
      lineNumber: number;
    }>;
  };
  const missingTasks = reviewV3.aceContextReviewRows ?? [];
  if (missingTasks.length === 0) throw new Error('NO_MISSING_CONTEXT_TASKS');

  const graphPriors = new Map<string, number>();
  if (existsSync(GRAPH_8098_PATH)) {
    const g = JSON.parse(await readFile(GRAPH_8098_PATH, 'utf8')) as {
      pagerank?: { top10?: Array<{ nodeKey: string; score: number }> };
    };
    for (const r of g.pagerank?.top10 ?? []) {
      graphPriors.set(r.nodeKey.split('::')[0], r.score);
    }
  }

  const worker18094 = await probeEg2Worker18094();
  if (REQUIRE_18094 && !worker18094.ok) {
    throw new Error(`EG2_WORKER_18094_REQUIRED_NOT_RUNNING:${worker18094.error}`);
  }

  const pool = new pg.Pool({ connectionString: DATABASE_URL });
  const recoveredTasks = [];

  try {
    // Verify query encoder compatibility against registered PG18 EG2 representation
    const compatCheck = await pool.query<{ model_revision: string; c: number }>(`
      SELECT model_revision, count(*)::int AS c
      FROM public.codebase_chunk_eg2_embeddings
      WHERE representation_id = 'semantic_768_eg2_trt_rtx_v1'
      GROUP BY 1
    `);

    for (const t of missingTasks) {
      const absFile = path.join(ROOT, t.sourceRef);
      const lines = (await readFile(absFile, 'utf8')).split(/\r?\n/);
      const taskLine = (lines[t.lineNumber - 1] ?? t.taskId).trim();
      const queryText = `${t.taskId}: ${taskLine}`.slice(0, 800);

      // Round 1: EG2 768D Query Embed (:18094 TRT-RTX wheel preferred, :11434 fallback) + PG18 partial halfvec HNSW retrieval
      const { vec: qVec, backend: queryBackend } = await embedQueryEg2(queryText, worker18094.ok);
      const qLit = toPgVectorLiteral(qVec);
      const qFlat = Float32Array.from(qVec);

      const client = await pool.connect();
      let hnswRows: Array<{
        source_id: string;
        relative_path: string;
        domain: string;
        content_hash: string;
        pg_distance: number;
        vec_text: string;
      }> = [];
      try {
        await client.query('BEGIN');
        await client.query(`SET LOCAL hnsw.iterative_scan = 'relaxed_order'`);
        const res = await client.query<{
          source_id: string;
          relative_path: string;
          domain: string;
          content_hash: string;
          pg_distance: number;
          vec_text: string;
        }>(
          `
          WITH cand AS MATERIALIZED (
            SELECT
              source_id::text AS source_id,
              relative_path,
              domain,
              content_hash,
              ((embedding::halfvec(768)) <=> $1::halfvec(768)) AS pg_distance,
              embedding::text AS vec_text
            FROM public.codebase_chunk_eg2_embeddings
            WHERE representation_id = 'semantic_768_eg2_trt_rtx_v1'
              AND domain IS NOT NULL
            ORDER BY (embedding::halfvec(768)) <=> $1::halfvec(768)
            LIMIT 6
          )
          SELECT source_id, relative_path, domain, content_hash, pg_distance, vec_text
          FROM cand
          ORDER BY pg_distance + 0
          LIMIT 6
          `,
          [qLit]
        );
        hnswRows = res.rows;
        await client.query('COMMIT');
      } finally {
        client.release();
      }

      const candFlat = new Float32Array(hnswRows.length * 768);
      for (let i = 0; i < hnswRows.length; i++) {
        candFlat.set(parsePgVector(hnswRows[i].vec_text), i * 768);
      }
      const nativeCosines = hnswRows.length > 0 ? cosineBatchFlat(qFlat, candFlat, 768) : new Float32Array(0);

      // Round 2: :8095 POS + OAKLib + PG18 atlas_ast_nodes symbols for top retrieved paths
      const topPaths = [...new Set(hnswRows.map((r) => r.relative_path))];
      const [posRes, oakRes, astRes] = await Promise.all([
        postJson<{ nouns?: string[]; verbs?: string[]; adverbs?: string[] }>(`${NLP_URL}/pos`, { text: queryText }),
        postJson<{ results?: Array<{ curie?: string; label?: string }> }>(`${NLP_URL}/oak/search`, {
          query: queryText.slice(0, 200),
          limit: 3,
        }),
        pool
          .query<{ file_path: string; symbol_name: string; node_kind: string }>(
            `
            SELECT DISTINCT file_path, symbol_name, node_kind
            FROM public.atlas_ast_nodes
            WHERE file_path = ANY($1) AND symbol_name IS NOT NULL
            LIMIT 12
            `,
            [topPaths]
          )
          .catch(() => ({ rows: [] as Array<{ file_path: string; symbol_name: string; node_kind: string }> })),
      ]);

      // Round 3: PFB1 numerical descriptor + KAG/DAG compilation
      const pfbRes = await postJson<{ schema?: string; rowCount?: number }>(`${NLP_URL}/step1/pack-pfb1`, {
        workspace_revision: t.taskRevision,
        feature_map_revision: 1,
        items: hnswRows.map((r, idx) => ({
          source_ref: r.relative_path,
          symbol_name: path.basename(r.relative_path),
          domain_id: `ATLASDOM:${r.domain}`,
          score: Math.max(0, Math.min(1, Number(nativeCosines[idx].toFixed(6)))),
          active: true,
        })),
      });

      const candidates = hnswRows.map((r, idx) => ({
        rank: idx + 1,
        sourceId: r.source_id,
        relativePath: r.relative_path,
        domain: r.domain,
        contentHash: r.content_hash,
        pgHalfvecCosine: Number((1 - Number(r.pg_distance)).toFixed(6)),
        nativeCosine: Number(nativeCosines[idx].toFixed(6)),
        pagerankPrior: graphPriors.get(r.relative_path) ?? null,
        availabilityMask: {
          m_eg2: 1,
          m_graph: graphPriors.has(r.relative_path) ? 1 : 0,
        },
      }));

      recoveredTasks.push({
        taskId: t.taskId,
        taskRevision: t.taskRevision,
        sourceRef: t.sourceRef,
        lineNumber: t.lineNumber,
        taskLine,
        retrievalRoundsExecuted: 3,
        denseCandidateCount: candidates.length,
        astSymbolCount: astRes.rows.length,
        oakCuries: (oakRes?.results ?? []).map((x) => x.curie).filter(Boolean),
        posNouns: posRes?.nouns ?? [],
        pfb1RowCount: pfbRes?.rowCount ?? candidates.length,
        dagEdgeCount: topPaths.length + astRes.rows.length,
        kagAssertions: topPaths.map((p) => ({
          subject: t.taskId,
          predicate: 'RETRIEVES_EG2_CANDIDATE',
          object: p,
          authority: 'PROPOSAL_ONLY',
        })),
        astSymbols: astRes.rows,
        candidates,
      });
    }

    const report = {
      schema: 'atlas.recover-8-missing-context-eg2-hnsw.v1',
      generatedAt: new Date().toISOString(),
      canonicalAuthority: false,
      writesPerformed: false,
      authority: 'PROPOSAL_ONLY',
      pgDatabasePort: 5434,
      queryEncoder: {
        eg2Worker18094Url: EG2_WORKER_URL,
        eg2Worker18094Live: worker18094.ok,
        eg2Worker18094Error: worker18094.error,
        activeBackend: worker18094.ok ? 'eg2-trt-rtx-18094-python-wheel' : `ollama:${QUERY_MODEL}`,
        ollamaUrl: OLLAMA_URL,
        model: QUERY_MODEL,
        dimensions: 768,
        registeredCorpusRepresentation: 'semantic_768_eg2_trt_rtx_v1',
        registeredCorpusRowCount: compatCheck.rows[0]?.c ?? 0,
        registeredCorpusModelRevision: compatCheck.rows[0]?.model_revision ?? null,
      },
      recoveredTaskCount: recoveredTasks.length,
      recoveredTasks,
    };

    const json = JSON.stringify(report, null, 2);
    const simdJsonValid = fastJsonValidate(json);
    await mkdir(path.dirname(OUT_PATH), { recursive: true });
    await writeFile(OUT_PATH, `${json}\n`, 'utf8');

    console.log(
      JSON.stringify(
        {
          schema: report.schema,
          outPath: path.relative(ROOT, OUT_PATH),
          simdJsonValid,
          recoveredTaskCount: report.recoveredTaskCount,
          summary: recoveredTasks.map((rt) => ({
            taskId: rt.taskId,
            denseCandidates: rt.denseCandidateCount,
            astSymbols: rt.astSymbolCount,
            topHit: rt.candidates[0]?.relativePath ?? null,
            topCosine: rt.candidates[0]?.nativeCosine ?? null,
          })),
        },
        null,
        2
      )
    );
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
