#!/usr/bin/env tsx
/**
 * Adaptive MLP + Elman RNN + Linear Regression Next-Step Recommender (v1, Offline Challenger)
 *
 * Consumes:
 *  - Latest `.tmp/atlas/openspec-dag-kag-proposals-*.ndjson` (from build-openspec-dag-kag-ace-packets-v1.mts)
 *  - `.okf/corpora/keyword-corpus.yaml` (24 reference-only domain topics; canonical_authority: false)
 *
 * Non-promotional invariants:
 *  - `canonicalAuthority: false`, `writesPerformed: false`, `authority: "PROPOSAL_ONLY"`
 *  - Explicit availability mask `m_i` (missing EG2 cosine stays `null` with `m_eg2 = 0`, never imputed)
 *  - Trains a tiny 2-layer MLP (backprop) + Elman RNN sequence step + linear regression head
 *    on deterministic structural/helper/OKF-overlap targets for advisory Top-10 prioritization.
 */
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml } from '../../sveltekit-frontend/node_modules/yaml/dist/index.js';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const TMP_ATLAS = path.join(ROOT, '.tmp/atlas');
const OKF_CORPUS = path.join(ROOT, '.okf/corpora/keyword-corpus.yaml');
const OKF_PLAN_DEFAULT = path.join(TMP_ATLAS, 'okf-root-chunk-plan-v1.json');
const OUT_PATH = path.join(TMP_ATLAS, 'adaptive-mlp-rnn-recommendations-v1.json');
const DEEP_RESEARCH = process.argv.includes('--deep-research');
const SEARXNG_URL = (process.env.SEARXNG_URL ?? 'http://127.0.0.1:8889').replace(/\/$/, '');
const TRACE_MCP_URL = (process.env.TRACE_MCP_URL ?? 'http://127.0.0.1:8788').replace(/\/$/, '');

interface ProposalPacket {
  taskId?: string;
  taskRef?: string;
  changeId: string;
  sourcePath: string;
  lineNumber: number;
  kmeansClusterId: number;
  centroidSimilarity: number;
  dagKagHelpers: string[];
  recommendedMcpTools: string[];
  summary: string;
  featureVector64: number[];
}

interface OkfEntry {
  id: string;
  terms?: string[];
}

function seededRand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (1664525 * s + 1013904223) >>> 0;
    return s / 0xffffffff;
  };
}

function sigmoid(x: number): number {
  const c = Math.max(-20, Math.min(20, x));
  return 1 / (1 + Math.exp(-c));
}

function tanh(x: number): number {
  return Math.tanh(Math.max(-15, Math.min(15, x)));
}

async function loadLatestProposals(): Promise<{ path: string; rows: ProposalPacket[] }> {
  const entries = (await readdir(TMP_ATLAS))
    .filter((n) => n.startsWith('openspec-dag-kag-proposals-') && n.endsWith('.ndjson'))
    .sort();
  if (entries.length === 0) {
    throw new Error('NO_OPENSPEC_PROPOSALS_NDJSON_FOUND');
  }
  const latest = path.join(TMP_ATLAS, entries[entries.length - 1]);
  const lines = (await readFile(latest, 'utf8')).split(/\r?\n/).filter((l) => l.trim().length > 0);
  return { path: latest, rows: lines.map((l) => JSON.parse(l) as ProposalPacket) };
}

async function loadOkfTopics(): Promise<Array<{ id: string; terms: string[] }>> {
  const raw = await readFile(OKF_CORPUS, 'utf8');
  const parsed = parseYaml(raw) as { canonical_authority?: boolean; entries?: OkfEntry[] };
  if (parsed?.canonical_authority !== false) {
    throw new Error('OKF_CORPUS_MUST_NOT_CLAIM_CANONICAL_AUTHORITY');
  }
  return (parsed.entries ?? []).map((e) => ({
    id: e.id,
    terms: (e.terms ?? []).map((t) => t.toLowerCase()),
  }));
}

const { path: proposalsPath, rows } = await loadLatestProposals();
const okfTopics = await loadOkfTopics();

async function loadQualifiedEg2CosineBySourcePath(packets: readonly ProposalPacket[]) {
  const byPath = new Map<string, number>();
  const uniquePaths = [...new Set(packets.map((p) => String(p.sourcePath ?? '').replaceAll('\\', '/')).filter(Boolean))];
  if (uniquePaths.length === 0) return { byPath, status: 'NO_SOURCE_PATHS', endpoint: null as string | null };

  const embedEndpoints = [
    process.env.EG2_TRT_EMBED_URL ?? 'http://127.0.0.1:18094/embed',
    process.env.EG2_ONNX_EMBED_URL ?? 'http://127.0.0.1:8094/embed',
  ];
  let queryVec: number[] | null = null;
  let endpointUsed: string | null = null;
  const probeQuery = 'task: code retrieval | query: adaptive patch recommendation search runtime retrieval';

  for (const url of embedEndpoints) {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ texts: [probeQuery], dims: [768] }),
        signal: AbortSignal.timeout(4000),
      });
      if (!res.ok) continue;
      const body = (await res.json()) as { embeddings?: Record<string, number[][]> };
      const vec = body.embeddings?.['768']?.[0];
      if (Array.isArray(vec) && vec.length === 768 && vec.every((n) => typeof n === 'number' && Number.isFinite(n))) {
        queryVec = vec;
        endpointUsed = url;
        break;
      }
    } catch {
      // Try next EG2 endpoint; fail closed to null + m_eg2=0 if none respond.
    }
  }
  if (!queryVec) return { byPath, status: 'EG2_EMBED_UNAVAILABLE', endpoint: null };

  const require = createRequire(import.meta.url);
  const pg = require(path.join(ROOT, 'sveltekit-frontend/node_modules/pg'));
  const pool = new pg.Pool({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)), max: 1, connectionTimeoutMillis: 5000 });
  const client = await pool.connect();
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const vecLiteral = `[${queryVec.join(',')}]`;
    const res = await client.query(
      `SELECT relative_path, max(1 - (embedding <=> $1::halfvec(768)))::float8 AS cosine_sim
         FROM public.codebase_chunk_eg2_embeddings
        WHERE representation_id = 'semantic_768_eg2_trt_rtx_v1'
          AND relative_path = ANY($2::text[])
        GROUP BY relative_path`,
      [vecLiteral, uniquePaths],
    );
    await client.query('ROLLBACK');
    for (const row of res.rows) {
      const sim = Number(row.cosine_sim);
      if (Number.isFinite(sim)) {
        byPath.set(String(row.relative_path), Number(sim.toFixed(6)));
      }
    }
    return { byPath, status: byPath.size > 0 ? 'QUALIFIED_EG2_LOOKUP_APPLIED' : 'NO_MATCHING_EG2_ROWS', endpoint: endpointUsed };
  } catch {
    await client.query('ROLLBACK').catch(() => {});
    return { byPath, status: 'PG18_EG2_LOOKUP_FAILED', endpoint: endpointUsed };
  } finally {
    client.release();
    await pool.end();
  }
}

const eg2Lookup = await loadQualifiedEg2CosineBySourcePath(rows);

// Build masked numerical features (10-D):
// [x0: centroidSim, x1: helperDensity, x2: okfOverlap, x3: mcpToolCount, x4: eg2Score(0 if null),
//  m0: 1, m1: 1, m2: 1, m3: 1, m4: 1 if eg2Score !== null else 0]
const INPUT_DIM = 10;
const HIDDEN_DIM = 8;

interface Sample {
  packet: ProposalPacket;
  x: number[];
  eg2Score: number | null;
  okfMatches: string[];
  target: number;
}

const samples: Sample[] = rows.map((p) => {
  const lower = `${p.changeId} ${p.summary}`.toLowerCase();
  const matchedTopics = okfTopics.filter((t) => t.terms.some((term) => lower.includes(term))).map((t) => t.id);
  const okfOverlap = Math.min(1, matchedTopics.length / 4);
  const helperDensity = Math.min(1, (p.dagKagHelpers?.length ?? 0) / 4);
  const mcpToolNorm = Math.min(1, (p.recommendedMcpTools?.length ?? 0) / 4);
  const normPath = String(p.sourcePath ?? '').replaceAll('\\', '/');
  const lookedUp = eg2Lookup.byPath.get(normPath);
  const eg2Score: number | null = typeof lookedUp === 'number' && Number.isFinite(lookedUp) ? lookedUp : null;
  const mEg2 = eg2Score !== null ? 1 : 0;
  const centSim = typeof p.centroidSimilarity === 'number' && Number.isFinite(p.centroidSimilarity) ? p.centroidSimilarity : 0;
  const x = [
    centSim,
    helperDensity,
    okfOverlap,
    mcpToolNorm,
    eg2Score ?? 0, // x'_4 = 0 only when m_4 = 0
    1,
    1,
    1,
    1,
    mEg2,
  ];
  // Advisory structural target combining helper density, OKF topic coverage, and cluster coherence
  const target = Number((0.4 * okfOverlap + 0.35 * helperDensity + 0.25 * Math.max(0, centSim)).toFixed(6));
  return { packet: p, x, eg2Score, okfMatches: matchedTopics, target };
});

// Initialize small MLP (10->8->1) + Elman RNN state (8->8) + Linear Regression head (10->1)
const rand = seededRand(20261204);
const w1 = Array.from({ length: HIDDEN_DIM }, () => Array.from({ length: INPUT_DIM }, () => (rand() - 0.5) * 0.2));
const wr = Array.from({ length: HIDDEN_DIM }, () => Array.from({ length: HIDDEN_DIM }, () => (rand() - 0.5) * 0.1));
const b1 = new Array<number>(HIDDEN_DIM).fill(0);
const w2 = Array.from({ length: HIDDEN_DIM }, () => (rand() - 0.5) * 0.2);
let b2 = 0;
const wLin = Array.from({ length: INPUT_DIM }, () => (rand() - 0.5) * 0.1);
let bLin = 0;

const lr = 0.03;
const epochs = 25;
let finalMse = 0;

for (let ep = 0; ep < epochs; ep++) {
  let mse = 0;
  let hPrev = new Array<number>(HIDDEN_DIM).fill(0);
  let prevCluster = -1;

  for (const s of samples) {
    if (s.packet.kmeansClusterId !== prevCluster) {
      hPrev = new Array<number>(HIDDEN_DIM).fill(0);
      prevCluster = s.packet.kmeansClusterId;
    }

    // Forward: MLP + Elman RNN recurrence
    const h = new Array<number>(HIDDEN_DIM).fill(0);
    for (let j = 0; j < HIDDEN_DIM; j++) {
      let z = b1[j];
      for (let i = 0; i < INPUT_DIM; i++) z += w1[j][i] * s.x[i];
      for (let k = 0; k < HIDDEN_DIM; k++) z += wr[j][k] * hPrev[k];
      h[j] = tanh(z);
    }

    let mlpOut = b2;
    for (let j = 0; j < HIDDEN_DIM; j++) mlpOut += w2[j] * h[j];
    const predMlp = sigmoid(mlpOut);

    // Linear regression head
    let predLin = bLin;
    for (let i = 0; i < INPUT_DIM; i++) predLin += wLin[i] * s.x[i];

    const pred = 0.7 * predMlp + 0.3 * Math.max(0, Math.min(1, predLin));
    const err = pred - s.target;
    mse += err * err;

    // Backprop (MLP + RNN 1-step + Linear head)
    const dPredMlp = 2 * err * 0.7 * predMlp * (1 - predMlp);
    for (let j = 0; j < HIDDEN_DIM; j++) {
      const dh = dPredMlp * w2[j] * (1 - h[j] * h[j]);
      w2[j] -= lr * dPredMlp * h[j];
      b1[j] -= lr * dh;
      for (let i = 0; i < INPUT_DIM; i++) w1[j][i] -= lr * dh * s.x[i];
      for (let k = 0; k < HIDDEN_DIM; k++) wr[j][k] -= lr * dh * hPrev[k];
    }
    b2 -= lr * dPredMlp;

    const dLin = 2 * err * 0.3;
    for (let i = 0; i < INPUT_DIM; i++) wLin[i] -= lr * dLin * s.x[i];
    bLin -= lr * dLin;

    hPrev = h;
  }
  finalMse = mse / Math.max(1, samples.length);
}

// Score & rank Top-10
const scored = samples.map((s) => {
  let z = bLin;
  for (let i = 0; i < INPUT_DIM; i++) z += wLin[i] * s.x[i];
  const h = new Array<number>(HIDDEN_DIM).fill(0);
  for (let j = 0; j < HIDDEN_DIM; j++) {
    let hj = b1[j];
    for (let i = 0; i < INPUT_DIM; i++) hj += w1[j][i] * s.x[i];
    h[j] = tanh(hj);
  }
  let mOut = b2;
  for (let j = 0; j < HIDDEN_DIM; j++) mOut += w2[j] * h[j];
  const score = Number((0.7 * sigmoid(mOut) + 0.3 * Math.max(0, Math.min(1, z))).toFixed(6));
  return {
    taskId: s.packet.taskId ?? s.packet.taskRef ?? `${s.packet.changeId}:L${s.packet.lineNumber}`,
    changeId: s.packet.changeId,
    sourcePath: s.packet.sourcePath,
    lineNumber: s.packet.lineNumber,
    kmeansClusterId: s.packet.kmeansClusterId,
    adaptiveScore: score,
    eg2CosineScore: s.eg2Score, // null (m_eg2 = 0)
    availabilityMask: s.x.slice(5),
    okfTopicMatches: s.okfMatches,
    recommendedMcpTools: s.packet.recommendedMcpTools,
    summary: s.packet.summary,
  };
});

scored.sort((a, b) => b.adaptiveScore - a.adaptiveScore || a.taskId.localeCompare(b.taskId));
const top10 = scored.slice(0, 10);

async function runOptionalDeepResearch(queryText: string) {
  if (!DEEP_RESEARCH) return { enabled: false, status: 'SKIPPED_FLAG_NOT_SET' };
  const searxng: Record<string, unknown> = { url: SEARXNG_URL, status: 'UNAVAILABLE', hits: [] };
  try {
    const res = await fetch(`${SEARXNG_URL}/search?q=${encodeURIComponent(queryText)}&format=json`, {
      signal: AbortSignal.timeout(4000),
    });
    if (res.ok) {
      const data = (await res.json()) as { results?: Array<{ title?: string; url?: string }> };
      searxng.status = 'LIVE_VERIFIED';
      searxng.hits = (data.results ?? []).slice(0, 3).map((r) => ({ title: r.title ?? '', url: r.url ?? '' }));
    } else {
      searxng.status = `HTTP_${res.status}`;
    }
  } catch (err) {
    searxng.status = `UNREACHABLE:${err instanceof Error ? err.message : String(err)}`;
  }

  const hypergraph: Record<string, unknown> = { url: TRACE_MCP_URL, status: 'UNAVAILABLE', edges: [] };
  try {
    const res = await fetch(`${TRACE_MCP_URL}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'hypergraph.search', arguments: { query: queryText, limit: 3 } },
      }),
      signal: AbortSignal.timeout(5000),
    });
    if (res.ok) {
      const raw = await res.text();
      const dataLine = raw.split(/\r?\n/).find((l) => l.startsWith('data: '));
      const parsed = JSON.parse(dataLine ? dataLine.slice(6) : raw);
      const text = parsed?.result?.content?.[0]?.text;
      hypergraph.status = parsed?.result?.isError ? 'TOOL_ERROR' : 'LIVE_VERIFIED';
      hypergraph.preview = typeof text === 'string' ? text.slice(0, 300) : null;
    }
  } catch (err) {
    hypergraph.status = `UNREACHABLE:${err instanceof Error ? err.message : String(err)}`;
  }
  return { enabled: true, query: queryText, searxng, hypergraph, authority: 'PROPOSAL_ONLY' };
}

let okfChunkPlanSummary: Record<string, unknown> | null = null;
try {
  const plan = JSON.parse(await readFile(OKF_PLAN_DEFAULT, 'utf8'));
  okfChunkPlanSummary = {
    path: path.relative(ROOT, OKF_PLAN_DEFAULT).replace(/\\/g, '/'),
    sourceCount: plan?.sources?.length ?? plan?.sourceCount ?? null,
    chunkCount: plan?.chunks?.length ?? plan?.chunkCount ?? null,
    workspaceRevision: plan?.workspaceRevision ?? null,
    coordinateContract: plan?.coordinateContract ?? null,
  };
} catch {
  okfChunkPlanSummary = null;
}

const topQuery = top10[0] ? `${top10[0].changeId} ${top10[0].okfTopicMatches.slice(0, 2).join(' ')}`.trim() : 'parent atlas retrieval';
const deepResearch = await runOptionalDeepResearch(topQuery);

const report = {
  schema: 'atlas.adaptive-mlp-rnn-recommendations.v1',
  generatedAt: new Date().toISOString(),
  proposalsInputPath: path.relative(ROOT, proposalsPath).replace(/\\/g, '/'),
  okfCorpusPath: '.okf/corpora/keyword-corpus.yaml',
  okfChunkPlanSummary,
  okfTopicCount: okfTopics.length,
  sampleCount: samples.length,
  eg2Lookup: {
    status: eg2Lookup.status,
    representationId: 'semantic_768_eg2_trt_rtx_v1',
    endpointUsed: eg2Lookup.endpoint,
    matchedCount: samples.filter((s) => s.eg2Score !== null).length,
    nullCount: samples.filter((s) => s.eg2Score === null).length,
  },
  epochs,
  finalMse: Number(finalMse.toFixed(6)),
  top10,
  deepResearch,
  gapsIdentified: [
    ...(samples.some((s) => s.eg2Score === null)
      ? [`EG2_PARTIAL_OR_NULL: ${samples.filter((s) => s.eg2Score === null).length}/${samples.length} proposals have m_eg2=0`]
      : []),
    'E3_WORKSPACE_NOT_ADMITTED: requires quiet workspace window for capture -> admit-workspace-revision-tournament-v1',
    'DOCS_DENSE_PARITY_UNPROVEN: :8788 needs restart with pinned compile-receipt + artifact-manifest',
    'E12_HUMAN_LABELS_PENDING: 2,433 candidates in golden-relevance-review-pool-bound-v1.ndjson await human 0-3 grades',
  ],
  authority: 'PROPOSAL_ONLY',
  canonicalAuthority: false,
  writesPerformed: false,
};

await mkdir(TMP_ATLAS, { recursive: true });
await writeFile(OUT_PATH, `${JSON.stringify(report, null, 2)}\n`, 'utf8');

console.log(
  JSON.stringify(
    {
      schema: report.schema,
      sampleCount: report.sampleCount,
      okfTopicCount: report.okfTopicCount,
      finalMse: report.finalMse,
      top10Preview: top10.slice(0, 5).map((r) => ({
        taskId: r.taskId,
        kmeansClusterId: r.kmeansClusterId,
        adaptiveScore: r.adaptiveScore,
        eg2CosineScore: r.eg2CosineScore,
        okfTopicMatches: r.okfTopicMatches,
      })),
      outPath: path.relative(ROOT, OUT_PATH).replace(/\\/g, '/'),
      okfChunkPlanSummary,
      deepResearch,
      canonicalAuthority: false,
      writesPerformed: false,
    },
    null,
    2,
  ),
);
