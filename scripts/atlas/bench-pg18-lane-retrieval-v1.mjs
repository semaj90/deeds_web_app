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
  // Read-only diagnostic: derive a normalized 512D MRL prefix from the
  // canonical EG2 768D row in PostgreSQL. This is not a stored/indexed lane.
  eg2_mrl512_derived: Object.freeze({
    laneId: 'eg2_mrl512_derived',
    table: 'public.codebase_chunk_eg2_embeddings',
    idColumn: 'source_id',
    vectorColumn: 'embedding',
    vectorCast: 'halfvec(512)',
    representationId: 'semantic_768_eg2_trt_rtx_v1',
    mrlDimensions: 512,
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

export function buildLaneVectorExpressionV1(cfg, alias = 'e') {
  if (cfg.mrlDimensions !== 512) return `${alias}.${cfg.vectorColumn}`;
  return `l2_normalize(subvector(${alias}.${cfg.vectorColumn}, 1, 512))`;
}

export function buildLaneExactQuerySqlV1(cfg, { k = 20, excludeQueryId = false } = {}) {
  const where = buildLaneWhereClauseV1(cfg, 'e');
  const vecParam = cfg.representationId ? '$2' : '$1';
  const limitParam = cfg.representationId ? '$3' : '$2';
  const vectorExpr = buildLaneVectorExpressionV1(cfg, 'e');
  return `
    SELECT e.${cfg.idColumn}::text AS id,
           (${vectorExpr} <=> ${vecParam}::${cfg.vectorCast}) AS distance
      FROM ${cfg.table} e
     WHERE ${where}${excludeQueryId ? ` AND e.${cfg.idColumn}::text <> ${cfg.representationId ? '$4' : '$3'}` : ''}
     ORDER BY ${vectorExpr} <=> ${vecParam}::${cfg.vectorCast}, e.${cfg.idColumn}
     LIMIT ${limitParam}
  `.trim();
}

export function buildLaneBinaryPrefilterRerankSqlV1(cfg, { excludeQueryId = false } = {}) {
  const where = buildLaneWhereClauseV1(cfg, 'e');
  const vecParam = cfg.representationId ? '$2' : '$1';
  const preLimitParam = cfg.representationId ? '$3' : '$2';
  const kParam = cfg.representationId ? '$4' : '$3';
  return `
    WITH ham AS MATERIALIZED (
      SELECT e.${cfg.idColumn} AS id, e.${cfg.vectorColumn} AS vec
        FROM ${cfg.table} e
       WHERE ${where}${excludeQueryId ? ` AND e.${cfg.idColumn}::text <> ${cfg.representationId ? '$5' : '$4'}` : ''}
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

// A planner setting alone is not evidence that the vector table was scanned
// exactly. Require a sequential scan and reject every index/bitmap scan in
// the actual EXPLAIN ANALYZE tree before treating it as the exact oracle.
export function summarizeExactPlanV1(explain) {
  const root = explain?.[0];
  if (!root?.Plan) throw new Error('EXACT_PLAN_MISSING');
  const nodes = [];
  const visit = (node) => {
    nodes.push({ node: node['Node Type'], relation: node['Relation Name'] ?? null,
      index: node['Index Name'] ?? null });
    for (const child of node.Plans ?? []) visit(child);
  };
  visit(root.Plan);
  const exact = nodes.some((n) => n.node === 'Seq Scan' && n.relation === 'codebase_chunk_eg2_embeddings')
    && !nodes.some((n) => /Index|Bitmap/i.test(n.node ?? ''));
  return { exact, nodes, executionMs: root['Execution Time'] ?? null, settings: root.Settings ?? {} };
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
  if (cfg.mrlDimensions && opts.prefilter !== 'none') {
    throw new Error('DERIVED_MRL512_DIAGNOSTIC_REQUIRES_PREFILTER_NONE');
  }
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
    // The reference ranks must be exact, independent of an installed HNSW
    // index. The measured derived MRL lane is also an exact scan, not an ANN
    // claim or a production serving path.
    await client.query('SET LOCAL enable_indexscan = off');
    await client.query('SET LOCAL enable_bitmapscan = off');
    if (opts.iterativeScan !== 'off') {
      await client.query(`SET LOCAL hnsw.iterative_scan = '${opts.iterativeScan}'`);
    }

    const where = buildLaneWhereClauseV1(cfg, 'e');
    const limitParam = cfg.representationId ? '$2' : '$1';
    const sampleSql = `
      SELECT e.${cfg.idColumn}::text AS id, e.${cfg.vectorColumn}::text AS vec,
             ${cfg.mrlDimensions ? `${buildLaneVectorExpressionV1(cfg, 'e')}::text` : 'NULL::text'} AS mrl_vec
        FROM ${cfg.table} e
       WHERE ${where}
       ORDER BY e.${cfg.idColumn}
       LIMIT ${limitParam}
    `;
    const sampleParams = cfg.representationId ? [cfg.representationId, opts.queries] : [opts.queries];
    const sampled = (await client.query(sampleSql, sampleParams)).rows;

    const exactSql = buildLaneExactQuerySqlV1(cfg, { k: opts.k, excludeQueryId: true });
    const oracleCfg = cfg.mrlDimensions ? resolveLaneConfigV1('eg2_rtx') : cfg;
    const oracleSql = buildLaneExactQuerySqlV1(oracleCfg, { k: opts.k, excludeQueryId: true });
    const binarySql = cfg.mrlDimensions ? null : buildLaneBinaryPrefilterRerankSqlV1(cfg, { excludeQueryId: true });

    let exactPlans = null;
    if (cfg.mrlDimensions && sampled.length) {
      const first = sampled[0];
      const explain = async (sql, vector) => summarizeExactPlanV1((await client.query(
        `EXPLAIN (ANALYZE, BUFFERS, SETTINGS, FORMAT JSON) ${sql}`,
        [cfg.representationId, vector, opts.k, first.id],
      )).rows[0]['QUERY PLAN']);
      exactPlans = { oracle: await explain(oracleSql, first.vec), derived: await explain(exactSql, first.mrl_vec) };
      if (!exactPlans.oracle.exact || !exactPlans.derived.exact) throw new Error('EXACT_PLAN_NOT_VERIFIED');
    }

    const overlaps = [];
    const exactMs = [];
    const prefilterMs = [];
    const laneMs = [];
    let firstSemanticIds = [];

    for (let i = 0; i < sampled.length; i += 1) {
      const row = sampled[i];
      const queryVec = cfg.mrlDimensions ? row.mrl_vec : row.vec;
      const exactParams = cfg.representationId ? [cfg.representationId, queryVec, opts.k, row.id] : [queryVec, opts.k, row.id];
      const t0 = performance.now();
      const exactRows = (await client.query(oracleSql, cfg.mrlDimensions ? [cfg.representationId, row.vec, opts.k, row.id] : exactParams)).rows;
      exactMs.push(performance.now() - t0);
      const exactSet = new Set(exactRows.map((r) => r.id));

      if (cfg.mrlDimensions) {
        const laneStart = performance.now();
        const laneRows = (await client.query(exactSql, exactParams)).rows;
        laneMs.push(performance.now() - laneStart);
        const hitCount = laneRows.filter((r) => exactSet.has(r.id)).length;
        overlaps.push(hitCount / Math.max(1, exactRows.length));
        if (i === 0) firstSemanticIds = laneRows.map((r) => r.id);
      } else if (opts.prefilter === 'binary_hamming') {
        const binParams = cfg.representationId
          ? [cfg.representationId, row.vec, opts.prefilterLimit, opts.k, row.id]
          : [row.vec, opts.prefilterLimit, opts.k, row.id];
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

    let storageObservation = null;
    if (cfg.mrlDimensions) {
      const storage = (await client.query(`
        SELECT min(pg_typeof(e.embedding)::text) AS stored_type,
               count(*)::bigint AS rows,
               avg(pg_column_size(e.embedding))::numeric(12,2)::text AS avg_stored_bytes,
               avg(pg_column_size(l2_normalize(subvector(e.embedding, 1, 512))))::numeric(12,2)::text AS avg_derived_mrl512_bytes,
               coalesce((
                 SELECT jsonb_agg(jsonb_build_object(
                   'index', ci.relname,
                   'bytes', pg_relation_size(i.indexrelid),
                   'definition', pg_get_indexdef(i.indexrelid)
                 ) ORDER BY ci.relname)
                   FROM pg_index i
                   JOIN pg_class ci ON ci.oid = i.indexrelid
                  WHERE i.indrelid = 'public.codebase_chunk_eg2_embeddings'::regclass
                    AND pg_get_indexdef(i.indexrelid) ILIKE '%embedding%'
               ), '[]'::jsonb) AS embedding_indexes
          FROM public.codebase_chunk_eg2_embeddings e
         WHERE e.representation_id = $1
      `, [cfg.representationId])).rows[0];
      storageObservation = {
        storedType: storage?.stored_type ?? null,
        rows: Number(storage?.rows ?? 0),
        avgStored768Bytes: storage?.avg_stored_bytes ?? null,
        avgDerivedMrl512Bytes: storage?.avg_derived_mrl512_bytes ?? null,
        existingEmbeddingIndexes: storage?.embedding_indexes ?? [],
        fullPrecisionEg2ReferenceCompared: false,
        note: 'Storage sizes are measured for the current halfvec parent and an on-the-fly derived halfvec prefix; this does not measure a halfvec-vs-FP32 recall or index-size challenger.',
      };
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
          comparedAgainst: cfg.mrlDimensions ? 'eg2_rtx exact top-k on the same stored EG2 rows' : `exact ${cfg.laneId} top-k`,
          transform: cfg.mrlDimensions ? 'l2_normalize(subvector(canonical_eg2_768,1,512))' : 'identity',
          prefilter: opts.prefilter,
          iterativeScan: opts.iterativeScan,
          k: opts.k,
          prefilterLimit: opts.prefilter === 'binary_hamming' ? opts.prefilterLimit : null,
          numQueries: sampled.length,
          selfMatchExcluded: true,
          querySampling: 'stored vectors ordered by source id; not representative labeled queries',
          exactPlans,
          avgRecallAtK: overlaps.length ? Number((overlaps.reduce((a, b) => a + b, 0) / overlaps.length).toFixed(4)) : null,
          minRecallAtK: overlaps.length ? Number(Math.min(...overlaps).toFixed(4)) : null,
          avgExactMs: avg(exactMs),
          avgPrefilterMs: avg(prefilterMs),
          avgLaneMs: avg(laneMs),
          storageObservation,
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
