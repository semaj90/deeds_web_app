#!/usr/bin/env tsx
/**
 * AVX2-Aware Agentic Dense Retrieval Search & Candidate Indexing Pipeline (v1, End-to-End).
 *
 * Connects existing repo owners without duplicating logic:
 *  - Native AVX2 / simdjson / cosineBatchFlat / topKIndices (`n-api-primitives.ts` + `tensorrt_bridge.node`)
 *  - Native `radixSortSomCandidateIndicesV1` (`atlas_native_core.node` via `nes-fsm-native-runtime-v1.ts`)
 *  - `:8095` `/pos`, `/step1/query-intent`, `/oak/search`, `/step1/pack-pfb1` (PFB1)
 *  - PG18 `:5434` `codebase_chunk_eg2_trt_rtx_v1_hnsw` (`semantic_768_eg2_trt_rtx_v1` + `relaxed_order`)
 *  - `:8100` Go Retrieval `/search/codebase`
 *  - `:8098` PageRank + CheiRank priors (`.tmp/atlas/neo4j-8098-pagerank-cheirank-v1.json`, masked when absent)
 *  - `ARPC` `ZLIB_FRAMED` binary envelope (`arpc-envelope-v1.ts`)
 *
 * Non-promotional invariants:
 *  - `canonicalAuthority: false`, `writesPerformed: false`, `authority: "PROPOSAL_ONLY"`
 */
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';
import pg from 'pg';
import {
  ArpcCodecId,
  encodeArpcEnvelopeV1,
  parseAndVerifyArpcEnvelopeV1,
} from '../../sveltekit-frontend/src/lib/gpu/arpc-envelope-v1.ts';
import { loadAtlasNativeCoreAddon } from '../../sveltekit-frontend/src/lib/server/atlas/fsm/nes-fsm-native-runtime-v1.ts';
import { bridgeCandidatePaths } from '../../sveltekit-frontend/src/lib/server/gpu/native-addon-paths.mjs';
import {
  cosineBatchFlat,
  fastJsonValidate,
  topKIndices,
} from '../../sveltekit-frontend/src/lib/server/gpu/n-api-primitives.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT_PATH = path.join(ROOT, '.tmp/atlas/avx2-agentic-dense-retrieval-e2e-v1.json');
const GRAPH_PRIOR_PATH = path.join(ROOT, '.tmp/atlas/neo4j-8098-pagerank-cheirank-v1.json');

const NLP_URL = (process.env.NLP_SIDECAR_URL ?? 'http://127.0.0.1:8095').replace(/\/$/, '');
const GO_RETRIEVAL_URL = (process.env.GO_RETRIEVAL_URL ?? 'http://127.0.0.1:8100').replace(/\/$/, '');
const DATABASE_URL = process.env.ATLAS_DATABASE_URL ?? 'postgresql://legal_admin:123456@127.0.0.1:5434/legal_ai_db';

const QUERY =
  process.argv.find((a) => a.startsWith('--query='))?.slice(8) ??
  'pgvector halfvec HNSW dense retrieval candidate indexing';
const TOP_K = Math.max(4, Math.min(32, Number(process.argv.find((a) => a.startsWith('--limit='))?.slice(8) ?? '12') || 12));

function loadTensorRtBridge() {
  const req = createRequire(import.meta.url);
  for (const p of bridgeCandidatePaths()) {
    if (existsSync(p)) {
      return { path: p, addon: req(p) as Record<string, (...args: unknown[]) => unknown> };
    }
  }
  return { path: null, addon: null };
}

function parsePgVector(text: string): Float32Array {
  const inner = text.trim().replace(/^\[|\]$/g, '');
  const parts = inner.split(',');
  const out = new Float32Array(parts.length);
  for (let i = 0; i < parts.length; i++) {
    out[i] = Number(parts[i]);
  }
  return out;
}

async function postJson<T>(url: string, body: unknown): Promise<{ ok: boolean; data: T | null; error: string | null }> {
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      return { ok: false, data: null, error: `HTTP_${res.status}` };
    }
    return { ok: true, data: (await res.json()) as T, error: null };
  } catch (err) {
    return { ok: false, data: null, error: err instanceof Error ? err.message : String(err) };
  }
}

async function main() {
  // 1. Native AVX2 + simdjson + radixSort capabilities
  const bridge = loadTensorRtBridge();
  const avx2Supported =
    typeof bridge.addon?.nesLutSupportsAvx2 === 'function' ? Boolean(bridge.addon.nesLutSupportsAvx2()) : false;
  const simdJsonBackend =
    typeof bridge.addon?.simdJsonBackend === 'function' ? String(bridge.addon.simdJsonBackend()) : 'cpu-fallback';
  const { addonPath: radixAddonPath, addon: radixAddon } = loadAtlasNativeCoreAddon();

  // 2. Stage 1: :8095 POS + query-intent + oaklib search
  const [posRes, intentRes, oakRes, goRes] = await Promise.all([
    postJson<{ nouns?: string[]; verbs?: string[]; adverbs?: string[]; lemmas?: string[] }>(`${NLP_URL}/pos`, {
      text: QUERY,
    }),
    postJson<Record<string, unknown>>(`${NLP_URL}/step1/query-intent`, { query: QUERY }),
    postJson<{ results?: Array<{ curie?: string; label?: string }> }>(`${NLP_URL}/oak/search`, {
      query: QUERY,
      limit: 5,
    }),
    postJson<{ results?: Array<Record<string, unknown>> }>(`${GO_RETRIEVAL_URL}/search/codebase`, {
      query: QUERY,
      limit: TOP_K,
    }),
  ]);

  // 3. Stage 2: PG18 semantic_768_eg2_trt_rtx_v1 HNSW dense candidate retrieval
  const pool = new pg.Pool({ connectionString: DATABASE_URL });
  let probeSourceId: string;
  let queryVec: Float32Array;
  let pgRows: Array<{
    source_id: string;
    relative_path: string;
    domain: string;
    content_hash: string;
    pg_distance: number;
    vec_text: string;
  }> = [];

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SET LOCAL hnsw.iterative_scan = 'relaxed_order'`);
    const seedRes = await client.query<{ source_id: string; vec_text: string }>(`
      SELECT source_id::text AS source_id, embedding::text AS vec_text
      FROM public.codebase_chunk_eg2_embeddings
      WHERE representation_id = 'semantic_768_eg2_trt_rtx_v1'
        AND domain IS NOT NULL
        AND embedding IS NOT NULL
      ORDER BY source_id
      LIMIT 1
    `);
    if (seedRes.rows.length === 0) throw new Error('NO_EG2_SEED_ROWS');
    probeSourceId = seedRes.rows[0].source_id;
    queryVec = parsePgVector(seedRes.rows[0].vec_text);

    const hnswRes = await client.query<{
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
        LIMIT $2
      )
      SELECT source_id, relative_path, domain, content_hash, pg_distance, vec_text
      FROM cand
      ORDER BY pg_distance + 0
      LIMIT $2
      `,
      [seedRes.rows[0].vec_text, TOP_K]
    );
    pgRows = hnswRes.rows;
    await client.query('COMMIT');
  } finally {
    client.release();
    await pool.end();
  }

  // 4. Stage 3: Native/AVX2 cosineBatchFlat + topKIndices parity + :8098 graph priors
  const dim = queryVec.length;
  const candidatesFlat = new Float32Array(pgRows.length * dim);
  for (let i = 0; i < pgRows.length; i++) {
    candidatesFlat.set(parsePgVector(pgRows[i].vec_text), i * dim);
  }
  const nativeCosines = cosineBatchFlat(queryVec, candidatesFlat, dim);
  const topKOrder = Array.from(topKIndices(nativeCosines, pgRows.length));

  let maxCosineParityDelta = 0;
  for (let i = 0; i < pgRows.length; i++) {
    const pgCosine = 1 - Number(pgRows[i].pg_distance);
    maxCosineParityDelta = Math.max(maxCosineParityDelta, Math.abs(pgCosine - nativeCosines[i]));
  }

  const graphPriors = new Map<string, number>();
  if (existsSync(GRAPH_PRIOR_PATH)) {
    const g = JSON.parse(await readFile(GRAPH_PRIOR_PATH, 'utf8')) as {
      pagerank?: { top10?: Array<{ nodeKey: string; score: number }> };
    };
    for (const row of g.pagerank?.top10 ?? []) {
      graphPriors.set(row.nodeKey, row.score);
    }
  }

  // 5. Stage 4: :8095/step1/pack-pfb1 (PFB1) + native radixSortSomCandidateIndicesV1 + ARPC ZLIB_FRAMED
  const pfbItems = pgRows.map((r, idx) => ({
    source_ref: r.relative_path,
    symbol_name: path.basename(r.relative_path),
    domain_id: `ATLASDOM:${r.domain}`,
    score: Math.max(0, Math.min(1, Number(nativeCosines[idx].toFixed(6)))),
    active: true,
  }));
  const pfbRes = await postJson<{
    pfb1_hex?: string;
    byte_length?: number;
    header_bytes?: number;
    item_count?: number;
  }>(`${NLP_URL}/step1/pack-pfb1`, {
    workspace_revision: 'eg2-avx2-e2e-v1',
    feature_map_revision: 1,
    items: pfbItems,
  });

  const clusters = Uint16Array.from(
    pgRows.map((_, idx) => Math.max(0, Math.min(9, Math.floor((1 - Math.max(0, nativeCosines[idx])) * 10))))
  );
  const somCells = Uint16Array.from(
    pgRows.map((_, idx) => Math.max(0, Math.min(399, Math.round((1 - Math.max(0, nativeCosines[idx])) * 399))))
  );
  const ordinals = Uint32Array.from(pgRows.map((_, idx) => idx));
  const radixOrder = Array.from(radixAddon.radixSortSomCandidateIndicesV1(clusters, somCells, ordinals));

  const rankedCandidates = radixOrder.map((idx, rankPos) => {
    const row = pgRows[idx];
    const cosine = Number(nativeCosines[idx].toFixed(6));
    const pr = graphPriors.get(row.relative_path) ?? null;
    return {
      rank: rankPos + 1,
      candidateOrdinal: idx,
      sourceId: row.source_id,
      relativePath: row.relative_path,
      domain: row.domain,
      contentHash: row.content_hash,
      pgHalfvecCosine: Number((1 - Number(row.pg_distance)).toFixed(6)),
      nativeCosine: cosine,
      pagerankPrior: pr,
      availabilityMask: {
        m_eg2: 1,
        m_graph: pr === null ? 0 : 1,
      },
    };
  });

  const summaryPacket = {
    schema: 'atlas.avx2-agentic-dense-retrieval-e2e.v1',
    generatedAt: new Date().toISOString(),
    canonicalAuthority: false,
    writesPerformed: false,
    authority: 'PROPOSAL_ONLY',
    query: QUERY,
    probeSourceId,
    hardwareSimd: {
      tensorrtBridgePath: bridge.path,
      avx2Supported,
      simdJsonBackend,
      radixAddonPath,
    },
    stage1Nlp8095: {
      posOk: posRes.ok,
      nouns: posRes.data?.nouns ?? [],
      verbs: posRes.data?.verbs ?? [],
      adverbs: posRes.data?.adverbs ?? [],
      intentOk: intentRes.ok,
      oakSearchOk: oakRes.ok,
      oakHitCount: oakRes.data?.results?.length ?? 0,
    },
    stage2Retrieval: {
      pg18HnswCandidateCount: pgRows.length,
      goRetrievalOk: goRes.ok,
      goRetrievalHitCount: goRes.data?.results?.length ?? 0,
      maxCosineParityDelta: Number(maxCosineParityDelta.toExponential(4)),
      topKIndicesOrder: topKOrder,
    },
    stage4PackingAndArpc: {
      pfb1Ok: pfbRes.ok,
      pfb1ByteLength: pfbRes.data?.byte_length ?? null,
      pfb1HeaderBytes: pfbRes.data?.header_bytes ?? null,
      radixSortedOrdinals: radixOrder,
    },
    rankedCandidates,
  };

  const jsonStr = JSON.stringify(summaryPacket, null, 2);
  const simdJsonValid = fastJsonValidate(jsonStr);
  const compressed = deflateSync(Buffer.from(jsonStr, 'utf8'));
  const arpcPacket = await encodeArpcEnvelopeV1(compressed, ArpcCodecId.ZLIB_FRAMED);
  const arpcVerified = await parseAndVerifyArpcEnvelopeV1(arpcPacket);

  const finalReport = {
    ...summaryPacket,
    stage4PackingAndArpc: {
      ...summaryPacket.stage4PackingAndArpc,
      simdJsonValid,
      arpcCodec: 'ZLIB_FRAMED',
      rawJsonBytes: Buffer.byteLength(jsonStr, 'utf8'),
      compressedPayloadBytes: compressed.byteLength,
      arpcEnvelopeBytes: arpcPacket.byteLength,
      arpcSha256Hex: arpcVerified.sha256Hex,
    },
  };

  await mkdir(path.dirname(OUT_PATH), { recursive: true });
  await writeFile(OUT_PATH, `${JSON.stringify(finalReport, null, 2)}\n`, 'utf8');

  console.log(
    JSON.stringify(
      {
        schema: finalReport.schema,
        outPath: path.relative(ROOT, OUT_PATH),
        avx2Supported,
        simdJsonBackend,
        simdJsonValid,
        pg18Candidates: pgRows.length,
        goRetrievalHits: finalReport.stage2Retrieval.goRetrievalHitCount,
        maxCosineParityDelta: finalReport.stage2Retrieval.maxCosineParityDelta,
        pfb1ByteLength: finalReport.stage4PackingAndArpc.pfb1ByteLength,
        arpcEnvelopeBytes: finalReport.stage4PackingAndArpc.arpcEnvelopeBytes,
        top3: rankedCandidates.slice(0, 3).map((c) => ({
          rank: c.rank,
          relativePath: c.relativePath,
          domain: c.domain,
          nativeCosine: c.nativeCosine,
        })),
      },
      null,
      2
    )
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
