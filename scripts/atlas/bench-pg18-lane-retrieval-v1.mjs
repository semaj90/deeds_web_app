#!/usr/bin/env node
// Modular, lane-parameterized PG18 read-only retrieval & recall benchmark (v1).
//
// Evaluates exact halfvec/vector cosine vs binary_quantize(::bit(768)) Hamming prefilter
// -> halfvec/vector exact rerank, pgvector 0.8+ hnsw.iterative_scan modes, and optional
// ParadeDB BM25 + semantic single-vote RRF fusion.
// Read-only (BEGIN READ ONLY ... ROLLBACK); never writes to PG18/Qdrant/Valkey.

import { createRequire } from 'node:module';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

export const LANE_CONFIGS_V1 = Object.freeze({
  eg2_rtx: Object.freeze({
    laneId: 'eg2_rtx',
    table: 'public.codebase_chunk_eg2_embeddings',
    idColumn: 'source_id',
    vectorColumn: 'embedding',
    vectorCast: 'halfvec(768)',
    representationId: 'semantic_768_eg2_trt_rtx_v1',
  }),
  eg2_semantic: Object.freeze({
    laneId: 'eg2_semantic',
    table: 'public.codebase_chunk_eg2_embeddings',
    idColumn: 'source_id',
    vectorColumn: 'embedding',
    vectorCast: 'halfvec(768)',
    representationId: 'semantic_768_eg2_trt_rtx_v1',
  }),
  eg2_q8: Object.freeze({
    laneId: 'eg2_q8',
    table: 'public.codebase_chunk_eg2_embeddings',
    idColumn: 'source_id',
    vectorColumn: 'embedding',
    vectorCast: 'halfvec(768)',
    representationId: 'embeddinggemma2-q8-challenger',
  }),
  eg1_semantic: Object.freeze({
    laneId: 'eg1_semantic',
    table: 'public.codebase_chunk_index',
    idColumn: 'id',
    vectorColumn: 'content_embedding_768',
    vectorCast: 'vector(768)',
    representationId: null,
  }),
});

export const ITERATIVE_SCAN_MODES_V1 = new Set(['off', 'strict_order', 'relaxed_order']);

export function resolveLaneConfigV1(laneId) {
  const cfg = LANE_CONFIGS_V1[laneId];
  if (!cfg) {
    throw new Error(`UNSUPPORTED_LANE:${laneId} (expected: ${Object.keys(LANE_CONFIGS_V1).join(', ')})`);
  }
  return cfg;
}

export function buildLaneWhereClauseV1(cfg, alias = 'e') {
  return cfg.representationId
    ? `${alias}.representation_id = $1`
    : `${alias}.${cfg.vectorColumn} IS NOT NULL`;
}

export function buildLaneExactQuerySqlV1(cfg, { k = 20 } = {}) {
  const where = buildLaneWhereClauseV1(cfg, 'e');
  const vecParam = cfg.representationId ? '$2' : '$1';
  const limitParam = cfg.representationId ? '$3' : '$2';
  return `
    SELECT e.${cfg.idColumn}::text AS id,
           (e.${cfg.vectorColumn} <=> ${vecParam}::${cfg.vectorCast}) AS distance
      FROM ${cfg.table} e
     WHERE ${where}
     ORDER BY e.${cfg.vectorColumn} <=> ${vecParam}::${cfg.vectorCast}, e.${cfg.idColumn}
     LIMIT ${limitParam}
  `.trim();
}

export function buildLaneBinaryPrefilterRerankSqlV1(cfg) {
  const where = buildLaneWhereClauseV1(cfg, 'e');
  const vecParam = cfg.representationId ? '$2' : '$1';
  const preLimitParam = cfg.representationId ? '$3' : '$2';
  const kParam = cfg.representationId ? '$4' : '$3';
  return `
    WITH ham AS MATERIALIZED (
      SELECT e.${cfg.idColumn} AS id, e.${cfg.vectorColumn} AS vec
        FROM ${cfg.table} e
       WHERE ${where}
       ORDER BY binary_quantize(e.${cfg.vectorColumn})::bit(768) <~> binary_quantize(${vecParam}::${cfg.vectorCast})::bit(768),
                e.${cfg.idColumn}
       LIMIT ${preLimitParam}
    )
    SELECT h.id::text AS id,
           (h.vec <=> ${vecParam}::${cfg.vectorCast}) AS distance
      FROM ham h
     ORDER BY h.vec <=> ${vecParam}::${cfg.vectorCast}, h.id
     LIMIT ${kParam}
  `.trim();
}

export function fuseSingleVoteRrfV1(semanticIds, bm25Ids, { kRrf = 60, limit = 10 } = {}) {
  const scores = new Map();
  semanticIds.forEach((id, idx) => {
    scores.set(id, (scores.get(id) ?? 0) + 1 / (kRrf + idx + 1));
  });
  bm25Ids.forEach((id, idx) => {
    scores.set(id, (scores.get(id) ?? 0) + 1 / (kRrf + idx + 1));
  });
  return [...scores.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([id, rrfScore]) => ({ id, rrfScore: Number(rrfScore.toFixed(6)) }));
}

export function parseCliArgsV1(argv) {
  const opts = {
    lane: 'eg2_rtx',
    prefilter: 'binary_hamming',
    iterativeScan: 'off',
    k: 20,
    prefilterLimit: 200,
    queries: 5,
    bm25Query: null,
  };
  for (const arg of argv) {
    if (arg.startsWith('--lane=')) opts.lane = arg.slice('--lane='.length);
    else if (arg.startsWith('--prefilter=')) opts.prefilter = arg.slice('--prefilter='.length);
    else if (arg.startsWith('--iterative-scan=')) opts.iterativeScan = arg.slice('--iterative-scan='.length);
    else if (arg.startsWith('--k=')) opts.k = Math.max(1, Number.parseInt(arg.slice('--k='.length), 10));
    else if (arg.startsWith('--prefilter-limit=')) opts.prefilterLimit = Math.max(1, Number.parseInt(arg.slice('--prefilter-limit='.length), 10));
    else if (arg.startsWith('--queries=')) opts.queries = Math.max(1, Number.parseInt(arg.slice('--queries='.length), 10));
    else if (arg.startsWith('--bm25-query=')) opts.bm25Query = arg.slice('--bm25-query='.length);
  }
  if (!ITERATIVE_SCAN_MODES_V1.has(opts.iterativeScan)) {
    throw new Error(`UNSUPPORTED_ITERATIVE_SCAN:${opts.iterativeScan}`);
  }
  if (opts.prefilter !== 'binary_hamming' && opts.prefilter !== 'none') {
    throw new Error(`UNSUPPORTED_PREFILTER:${opts.prefilter}`);
  }
  return opts;
}

async function runCli() {
  const opts = parseCliArgsV1(process.argv.slice(2));
  const cfg = resolveLaneConfigV1(opts.lane);
  const require = createRequire(import.meta.url);
  const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
  const dotenv = require(path.join(rootDir, 'sveltekit-frontend/node_modules/dotenv'));
  dotenv.config({
    path: [
      path.join(rootDir, 'sveltekit-frontend/.env.local'),
      path.join(rootDir, 'sveltekit-frontend/.env'),
      path.join(rootDir, '.env.local'),
      path.join(rootDir, '.env'),
    ],
    quiet: true,
  });
  const pg = require(path.join(rootDir, 'sveltekit-frontend/node_modules/pg'));
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();

  try {
    await client.query('BEGIN READ ONLY');
    if (opts.iterativeScan !== 'off') {
      await client.query(`SET LOCAL hnsw.iterative_scan = '${opts.iterativeScan}'`);
    }

    const where = buildLaneWhereClauseV1(cfg, 'e');
    const limitParam = cfg.representationId ? '$2' : '$1';
    const sampleSql = `
      SELECT e.${cfg.idColumn}::text AS id, e.${cfg.vectorColumn}::text AS vec
        FROM ${cfg.table} e
       WHERE ${where}
       ORDER BY e.${cfg.idColumn}
       LIMIT ${limitParam}
    `;
    const sampleParams = cfg.representationId ? [cfg.representationId, opts.queries] : [opts.queries];
    const sampled = (await client.query(sampleSql, sampleParams)).rows;

    const exactSql = buildLaneExactQuerySqlV1(cfg, { k: opts.k });
    const binarySql = buildLaneBinaryPrefilterRerankSqlV1(cfg);

    const overlaps = [];
    const exactMs = [];
    const prefilterMs = [];
    let firstSemanticIds = [];

    for (let i = 0; i < sampled.length; i += 1) {
      const row = sampled[i];
      const exactParams = cfg.representationId ? [cfg.representationId, row.vec, opts.k] : [row.vec, opts.k];
      const t0 = performance.now();
      const exactRows = (await client.query(exactSql, exactParams)).rows;
      exactMs.push(performance.now() - t0);
      const exactSet = new Set(exactRows.map((r) => r.id));

      if (opts.prefilter === 'binary_hamming') {
        const binParams = cfg.representationId
          ? [cfg.representationId, row.vec, opts.prefilterLimit, opts.k]
          : [row.vec, opts.prefilterLimit, opts.k];
        const t1 = performance.now();
        const binRows = (await client.query(binarySql, binParams)).rows;
        prefilterMs.push(performance.now() - t1);
        const hitCount = binRows.filter((r) => exactSet.has(r.id)).length;
        overlaps.push(hitCount / Math.max(1, exactRows.length));
        if (i === 0) firstSemanticIds = binRows.map((r) => r.id);
      } else {
        overlaps.push(1.0);
        if (i === 0) firstSemanticIds = exactRows.map((r) => r.id);
      }
    }

    let bm25Sample = null;
    let rrfTopHits = null;
    if (opts.bm25Query) {
      const bm25Rows = (
        await client.query(
          `SELECT id::text AS id, relative_path, paradedb.score(id) AS bm25_score
             FROM public.codebase_chunk_index
            WHERE id @@@ paradedb.parse($1)
            ORDER BY bm25_score DESC
            LIMIT $2`,
          [opts.bm25Query, opts.k]
        )
      ).rows;
      bm25Sample = bm25Rows.slice(0, 5);
      rrfTopHits = fuseSingleVoteRrfV1(
        firstSemanticIds,
        bm25Rows.map((r) => r.id),
        { limit: 5 }
      );
    }

    await client.query('ROLLBACK');

    const avg = (arr) => (arr.length ? Number((arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(3)) : null);
    console.log(
      JSON.stringify(
        {
          schema: 'atlas.pg18-lane-retrieval-bench.v1',
          writesPerformed: false,
          canonicalAuthority: false,
          lane: cfg.laneId,
          representationId: cfg.representationId,
          prefilter: opts.prefilter,
          iterativeScan: opts.iterativeScan,
          k: opts.k,
          prefilterLimit: opts.prefilter === 'binary_hamming' ? opts.prefilterLimit : null,
          numQueries: sampled.length,
          avgRecallAtK: overlaps.length ? Number((overlaps.reduce((a, b) => a + b, 0) / overlaps.length).toFixed(4)) : null,
          minRecallAtK: overlaps.length ? Number(Math.min(...overlaps).toFixed(4)) : null,
          avgExactMs: avg(exactMs),
          avgPrefilterMs: avg(prefilterMs),
          bm25Query: opts.bm25Query,
          bm25Sample,
          rrfTopHits,
        },
        null,
        2
      )
    );
  } finally {
    await client.end();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runCli().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
