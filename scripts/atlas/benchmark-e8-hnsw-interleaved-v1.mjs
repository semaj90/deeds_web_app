#!/usr/bin/env node
/**
 * E8 Randomized Interleaved Warm/Cold HNSW vs Exact Cosine Benchmark (v1, Read-Only)
 *
 * Compares:
 *  - default_hnsw (partial HNSW `domain IS NOT NULL`, default iterative_scan)
 *  - relaxed_hnsw (`SET LOCAL hnsw.iterative_scan = 'relaxed_order'`)
 *  - exact_cosine (`SET LOCAL enable_indexscan = off; SET LOCAL enable_bitmapscan = off`)
 * across randomized interleaved trials using real stored query vectors from `public.codebase_chunk_eg2_embeddings`.
 */
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';

const root = process.cwd();
const outPath = path.resolve(root, '.tmp/atlas/e8-hnsw-interleaved-benchmark-v1.json');
const databaseUrl = process.env.ATLAS_DATABASE_URL ?? 'postgresql://legal_admin:123456@127.0.0.1:5434/legal_ai_db';
const REPS = 8;

function median(vals) {
  const s = [...vals].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

const pool = new pg.Pool({ connectionString: databaseUrl });
try {
  const sample = await pool.query(`
    SELECT source_id::text AS source_id, (embedding::halfvec(768))::text AS vec
    FROM public.codebase_chunk_eg2_embeddings
    WHERE representation_id = 'semantic_768_eg2_trt_rtx_v1'
      AND domain IS NOT NULL
      AND embedding IS NOT NULL
    ORDER BY source_id
    LIMIT 1
  `);
  if (sample.rows.length === 0) throw new Error('NO_EG2_HALFVEC_ROWS');
  const queryVec = sample.rows[0].vec;

  const schedule = [];
  for (let i = 0; i < REPS; i++) {
    schedule.push('default_hnsw', 'relaxed_hnsw', 'exact_cosine');
  }
  // Fisher-Yates shuffle
  for (let i = schedule.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [schedule[i], schedule[j]] = [schedule[j], schedule[i]];
  }

  const results = { default_hnsw: [], relaxed_hnsw: [], exact_cosine: [] };
  const top10Ids = { default_hnsw: null, relaxed_hnsw: null, exact_cosine: null };

  for (const mode of schedule) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      if (mode === 'relaxed_hnsw') {
        await client.query(`SET LOCAL hnsw.iterative_scan = 'relaxed_order'`);
      } else if (mode === 'exact_cosine') {
        await client.query(`SET LOCAL enable_indexscan = off`);
        await client.query(`SET LOCAL enable_bitmapscan = off`);
      }
      const t0 = performance.now();
      const res = await client.query(
        `
        WITH cand AS MATERIALIZED (
          SELECT source_id::text AS source_id, ((embedding::halfvec(768)) <=> $1::halfvec(768)) AS distance
          FROM public.codebase_chunk_eg2_embeddings
          WHERE representation_id = 'semantic_768_eg2_trt_rtx_v1'
            AND domain IS NOT NULL
          ORDER BY (embedding::halfvec(768)) <=> $1::halfvec(768)
          LIMIT 10
        )
        SELECT source_id, distance
        FROM cand
        ORDER BY distance + 0
        LIMIT 10
        `,
        [queryVec]
      );
      const ms = Number((performance.now() - t0).toFixed(3));
      await client.query('COMMIT');
      results[mode].push(ms);
      if (!top10Ids[mode]) top10Ids[mode] = res.rows.map((r) => r.source_id);
    } finally {
      client.release();
    }
  }

  const exactSet = new Set(top10Ids.exact_cosine ?? []);
  const recall = (ids) => (ids ? ids.filter((id) => exactSet.has(id)).length / Math.max(1, exactSet.size) : 0);

  const report = {
    schema: 'atlas.e8-hnsw-interleaved-benchmark.v1',
    canonicalAuthority: false,
    writesPerformed: false,
    probeSourceId: sample.rows[0].source_id,
    repetitionsPerMode: REPS,
    modes: {
      default_hnsw: {
        samplesMs: results.default_hnsw,
        medianMs: Number(median(results.default_hnsw).toFixed(3)),
        recallAt10VsExact: recall(top10Ids.default_hnsw),
      },
      relaxed_hnsw: {
        samplesMs: results.relaxed_hnsw,
        medianMs: Number(median(results.relaxed_hnsw).toFixed(3)),
        recallAt10VsExact: recall(top10Ids.relaxed_hnsw),
      },
      exact_cosine: {
        samplesMs: results.exact_cosine,
        medianMs: Number(median(results.exact_cosine).toFixed(3)),
        recallAt10VsExact: 1.0,
      },
    },
  };
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  console.log(JSON.stringify(report, null, 2));
} finally {
  await pool.end();
}
