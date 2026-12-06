#!/usr/bin/env tsx
/**
 * Recover 8 `NO_ACE_CONTEXT_ADMISSION` Tasks via Live PG18 EG2 halfvec(768) HNSW +
 * The pinned TensorRT-RTX EG2 worker (`:18094`) query encoder + :8095 POS/OBO/PFB1 +
 * PG18 `atlas_ast_nodes` + KAG/DAG/HyperGraphRAG (v1, PROPOSAL_ONLY).
 */
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { createHash } from 'node:crypto';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';
import { formatEmbeddingGemmaInputV1 } from '../../sveltekit-frontend/src/lib/server/atlas/embedding/embeddinggemma-task-representation-v1.ts';
import { cosineBatchFlat, fastJsonValidate } from '../../sveltekit-frontend/src/lib/server/gpu/n-api-primitives.ts';
import {
  recipeFromCompileReceiptV1,
  validateEmbeddingResponseV1,
  validateTokenizeResponseV1,
  validateWorkerHealthV1,
} from './lib/eg2-reembed-batch-v1.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const REVIEW_V3_PATH = path.join(
  ROOT,
  '.tmp/atlas/openspec-okf-proposal-batches-current-workboard-20261204/task-identity-and-ace-context-review-v3.json'
);
const GRAPH_8098_PATH = path.join(ROOT, '.tmp/atlas/neo4j-8098-pagerank-cheirank-v1.json');
const OUT_PATH = path.join(ROOT, '.tmp/atlas/recover-8-missing-context-eg2-hnsw-v1.json');

const databaseEnv = loadRepoEnv(process.env);
const DATABASE_URL = resolveDatabaseUrl({
  ...databaseEnv,
  DATABASE_URL: process.env.ATLAS_DATABASE_URL ?? databaseEnv.DATABASE_URL,
});
const EG2_WORKER_URL = (process.env.EG2_WORKER_URL ?? 'http://127.0.0.1:18094').replace(/\/$/, '');
const EXPECTED_EG2_MODEL_ID = process.env.EG2_SERVER_MODEL_ID?.trim() ?? '';
const COMPILE_RECEIPT_PATH = process.env.EG2_COMPILE_RECEIPT_PATH?.trim() ?? '';
const COMPILE_RECEIPT_SHA256 = process.env.EG2_COMPILE_RECEIPT_SHA256?.trim() ?? '';
const NLP_URL = (process.env.NLP_SIDECAR_URL ?? 'http://127.0.0.1:8095').replace(/\/$/, '');

function parsePgVector(text: string): Float32Array {
  const parts = text.trim().replace(/^\[|\]$/g, '').split(',');
  const out = new Float32Array(parts.length);
  for (let i = 0; i < parts.length; i++) out[i] = Number(parts[i]);
  return out;
}

function toPgVectorLiteral(vec: number[]): string {
  return `[${vec.join(',')}]`;
}

async function probeEg2Worker18094(expectedModelId: string, recipe: ReturnType<typeof recipeFromCompileReceiptV1>): Promise<{ ok: boolean; health: Record<string, unknown> | null; error: string | null }> {
  try {
    const res = await fetch(`${EG2_WORKER_URL}/health`, { signal: AbortSignal.timeout(2500) });
    if (!res.ok) return { ok: false, health: null, error: `HTTP_${res.status}` };
    const health = (await res.json()) as Record<string, unknown>;
    const providers = Array.isArray(health.providers) ? health.providers : [];
    const requested = Array.isArray(health.requested_providers) ? health.requested_providers : [];
    if (health.status !== 'ok' || health.fallback_to_cpu !== false || health.fallback_used !== false ||
      health.gpu_lease_valid !== true || !health.gpu_lease_id || !Number.isSafeInteger(health.gpu_lease_generation) ||
      !providers.includes('NvTensorRTRTXExecutionProvider') || !requested.includes('NvTensorRTRTXExecutionProvider') ||
      typeof health.instance_id !== 'string' || !health.instance_id || typeof health.model_id !== 'string' ||
      health.model_id !== expectedModelId || !expectedModelId) {
      return { ok: false, health, error: 'EG2_WORKER_NOT_PROCESS_BOUND_TENSORRT_RTX' };
    }
    validateWorkerHealthV1(health, { expectedModelId, recipe, expectedMaxTokens: 512 });
    return { ok: true, health, error: null };
  } catch (err) {
    return { ok: false, health: null, error: err instanceof Error ? err.message : String(err) };
  }
}

async function embedQueryEg2(text: string, expectedModelId: string): Promise<{ vec: number[]; backend: string }> {
  const formatted = formatEmbeddingGemmaInputV1({ mode: 'code_retrieval_query', text }).formattedText;
  const tokenRes = await fetch(`${EG2_WORKER_URL}/tokenize`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ texts: [formatted] }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!tokenRes.ok) throw new Error(`EG2_18094_TOKENIZE_HTTP_${tokenRes.status}`);
  const tokenPayload = await tokenRes.json();
  if (tokenPayload.model_id !== expectedModelId) throw new Error('EG2_18094_TOKENIZER_MODEL_ID_MISMATCH');
  const tokenInfo = validateTokenizeResponseV1(tokenPayload, 1, 512);
  if (tokenInfo.wouldTruncate[0]) throw new Error('EG2_QUERY_WOULD_TRUNCATE_AT_512');
  const res = await fetch(`${EG2_WORKER_URL}/embed`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ texts: [formatted], dims: [768] }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`EG2_18094_EMBED_HTTP_${res.status}`);
  const data = await res.json();
  if (data.model_id !== expectedModelId || data.input_sha256?.[0] !== createHash('sha256').update(formatted, 'utf8').digest('hex')) {
    throw new Error('EG2_18094_QUERY_IDENTITY_MISMATCH');
  }
  const vec = validateEmbeddingResponseV1(data, 1, tokenInfo.wouldTruncate, 512)[0];
  return { vec, backend: 'eg2-trt-rtx-18094-python-wheel' };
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
  if (!EXPECTED_EG2_MODEL_ID || !COMPILE_RECEIPT_PATH || !/^[a-f0-9]{64}$/i.test(COMPILE_RECEIPT_SHA256)) {
    throw new Error('EG2_QUERY_MODEL_AND_COMPILE_RECEIPT_PINS_REQUIRED');
  }
  const recipe = recipeFromCompileReceiptV1(await readFile(path.resolve(ROOT, COMPILE_RECEIPT_PATH)), COMPILE_RECEIPT_SHA256);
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

  const worker18094 = await probeEg2Worker18094(EXPECTED_EG2_MODEL_ID, recipe);
  if (!worker18094.ok || !worker18094.health) throw new Error(`EG2_WORKER_18094_REQUIRED_NOT_RUNNING:${worker18094.error}`);

  const pool = new pg.Pool({ connectionString: DATABASE_URL });
  const recoveredTasks = [];

  try {
    // Verify query encoder compatibility against registered PG18 EG2 representation
    const compatCheck = await pool.query<{ c: number }>(`
      SELECT count(*)::int AS c
      FROM public.codebase_chunk_eg2_embeddings
      WHERE representation_id = $1 AND model_revision = $2
    `, ['semantic_768_eg2_trt_rtx_v1', recipe.modelRevision]);
    if (!Number.isSafeInteger(compatCheck.rows[0]?.c) || compatCheck.rows[0].c < 1) {
      throw new Error('EG2_QUERY_MODEL_REVISION_DOES_NOT_MATCH_REGISTERED_CORPUS');
    }

    for (const t of missingTasks) {
      const absFile = path.join(ROOT, t.sourceRef);
      const lines = (await readFile(absFile, 'utf8')).split(/\r?\n/);
      const taskLine = (lines[t.lineNumber - 1] ?? t.taskId).trim();
      const queryText = `${t.taskId}: ${taskLine}`.slice(0, 800);

      // Round 1: pinned TensorRT-RTX EG2 query embed + PG18 partial halfvec HNSW retrieval.
      const { vec: qVec, backend: queryBackend } = await embedQueryEg2(queryText, String(worker18094.health.model_id));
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
        await client.query('BEGIN READ ONLY');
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
            WHERE representation_id = $2 AND model_revision = $3
              AND domain IS NOT NULL
            ORDER BY (embedding::halfvec(768)) <=> $1::halfvec(768)
            LIMIT 6
          )
          SELECT source_id, relative_path, domain, content_hash, pg_distance, vec_text
          FROM cand
          ORDER BY pg_distance + 0
          LIMIT 6
          `,
          [qLit, 'semantic_768_eg2_trt_rtx_v1', recipe.modelRevision]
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
        activeBackend: 'eg2-trt-rtx-18094-python-wheel',
        modelId: worker18094.health.model_id,
        modelRevision: recipe.modelRevision,
        compileReceiptSha256: recipe.receiptSha256,
        workerInstanceId: worker18094.health.instance_id,
        gpuLeaseId: worker18094.health.gpu_lease_id,
        gpuLeaseGeneration: worker18094.health.gpu_lease_generation,
        dimensions: 768,
        registeredCorpusRepresentation: 'semantic_768_eg2_trt_rtx_v1',
        registeredCorpusRowCount: compatCheck.rows[0]?.c ?? 0,
        registeredCorpusModelRevision: recipe.modelRevision,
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
