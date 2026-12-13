#!/usr/bin/env node

/**
 * Read-only bounded semantic_768 exact-vs-HNSW replay.
 * It inspects the existing index and planner only; it never creates or alters
 * an index and never promotes the approximate result.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl, REPO_ROOT } from './connection-config.mjs';

// --lane=eg2 replays codebase_chunk_eg2_embeddings (one representation, one model revision).
// Default (no flag) keeps the original semantic_768 replay on codebase_chunk_index.content_embedding.
const LANE = process.argv.find((a) => a.startsWith('--lane='))?.slice('--lane='.length) ?? 'semantic768';
const outPath = path.join(
  REPO_ROOT,
  LANE === 'eg2'
    ? 'docs/reports/pgvector-eg2-semantic-768-exact-hnsw-replay-v1.json'
    : 'docs/reports/pgvector-semantic-768-exact-hnsw-replay-v1.json',
);
const pool = new pg.Pool({
  connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)),
  max: 1,
  connectionTimeoutMillis: 5000,
  statement_timeout: 30000,
});

const report = {
  schema: 'atlas.pgvector-semantic-768-exact-hnsw-replay.v1',
  generatedAt: new Date().toISOString(),
  readOnly: true,
  writesPerformed: false,
  canonicalAuthority: false,
  representation: 'semantic_768',
  column: 'public.codebase_chunk_index.content_embedding',
  index: null,
  filter: null,
  exact: null,
  hnsw: null,
  recallAtK: null,
  status: 'UNAVAILABLE',
};

const checksum = (rows) => `sha256:${crypto.createHash('sha256').update(JSON.stringify(rows)).digest('hex')}`;

// EG2 lane: the table has no source_revision or workspace_revision, so the result is
// a plumbing check on one representation and model revision, never revision-qualified proof.
async function runEg2Lane(pool, report) {
  const rep = process.argv.find((a) => a.startsWith('--representation='))?.slice('--representation='.length)
    ?? 'semantic_768_eg2_trt_rtx_v1';
  report.lane = 'eg2';
  report.representation = rep;
  report.column = 'public.codebase_chunk_eg2_embeddings.embedding';
  report.revisionQualified = false;

  await pool.query('BEGIN READ ONLY');
  const index = await pool.query(`
    SELECT indexname, indexdef
    FROM pg_indexes
    WHERE schemaname = 'public'
      AND tablename = 'codebase_chunk_eg2_embeddings'
      AND indexdef ILIKE '%USING hnsw%'
    ORDER BY indexname
  `);
  report.index = index.rows;
  if (index.rows.length === 0) {
    report.status = 'BLOCKED_HNSW_INDEX_MISSING';
    await pool.query('ROLLBACK');
    return;
  }

  // Deterministic seed set: the same rows are chosen on every run (md5 order over source_id).
  const nSeeds = Number(process.argv.find((a) => a.startsWith('--seeds='))?.slice('--seeds='.length) ?? 50);
  const seeds = await pool.query(`
    SELECT source_id::text AS source_id, model_revision
    FROM public.codebase_chunk_eg2_embeddings
    WHERE representation_id = $1 AND embedding IS NOT NULL
    ORDER BY md5(source_id::text)
    LIMIT $2
  `, [rep, nSeeds]);
  if (seeds.rows.length === 0) {
    report.status = 'BLOCKED_NO_REPRESENTATION_ROWS';
    await pool.query('ROLLBACK');
    return;
  }
  report.filter = {
    representationId: rep,
    modelRevisions: [...new Set(seeds.rows.map((row) => row.model_revision))],
    seedCount: seeds.rows.length,
    seedSelection: 'ORDER BY md5(source_id) LIMIT n (deterministic)',
    k: 10,
    efSearch: 40,
    tieTolerance: 1e-6,
    applied: true,
    revisionQualified: false,
    reason: 'EG2 rows carry no source_revision or workspace_revision. Exact and HNSW queries are restricted to one representation_id and model_revision only.',
  };

  const seedVec = `(SELECT embedding FROM public.codebase_chunk_eg2_embeddings
                    WHERE source_id = $1::uuid AND representation_id = $2 AND model_revision = $3)`;
  const topk = `
    SELECT source_id::text AS id, (embedding <=> ${seedVec})::float8 AS distance
    FROM public.codebase_chunk_eg2_embeddings
    WHERE representation_id = $2 AND model_revision = $3 AND embedding IS NOT NULL
    ORDER BY embedding <=> ${seedVec}, source_id
    LIMIT 10`;

  const perSeed = [];
  for (const s of seeds.rows) {
    const params = [s.source_id, rep, s.model_revision];
    // Exact: index scans off, so the planner cannot return an approximate answer.
    await pool.query('SET LOCAL enable_indexscan = off');
    await pool.query('SET LOCAL enable_bitmapscan = off');
    const exact = await pool.query(topk, params);
    // Approximate: HNSW forced, ef_search fixed at 40.
    await pool.query('SET LOCAL enable_indexscan = on');
    await pool.query('SET LOCAL enable_bitmapscan = on');
    await pool.query('SET LOCAL enable_seqscan = off');
    await pool.query('SET LOCAL hnsw.ef_search = 40');
    const hnsw = await pool.query(topk, params);

    const exactRows = exact.rows.map((row) => ({ id: row.id, distance: Number(row.distance) }));
    const hnswRows = hnsw.rows.map((row) => ({ id: row.id, distance: Number(row.distance) }));
    // Tie-aware hit: an HNSW row counts if its distance is within tolerance of the exact 10th distance.
    const tenth = exactRows.length === 10 ? exactRows[9].distance : null;
    const hits = tenth === null ? null : hnswRows.filter((row) => row.distance <= tenth + 1e-6).length;
    perSeed.push({
      sourceId: s.source_id,
      exactChecksum: checksum(exactRows),
      hnswChecksum: checksum(hnswRows),
      exactRows: exactRows.length,
      recall10: hits === null ? null : hits / 10,
    });
  }
  const scored = perSeed.filter((row) => row.recall10 !== null).map((row) => row.recall10);
  report.perSeed = perSeed;
  report.recallAtK = scored.length ? scored.reduce((a, b) => a + b, 0) / scored.length : null;
  report.recallMin = scored.length ? Math.min(...scored) : null;
  report.status = 'PLUMBING_REPLAY_PROVEN';
  await pool.query('ROLLBACK');
}

try {
  if (LANE === 'eg2') {
    await runEg2Lane(pool, report);
  } else {
  await pool.query('BEGIN READ ONLY');
  const index = await pool.query(`
    SELECT indexname, indexdef
    FROM pg_indexes
    WHERE schemaname = 'public'
      AND tablename = 'codebase_chunk_index'
      AND indexdef ILIKE '%USING hnsw%'
      AND indexdef ILIKE '%content_embedding%'
    ORDER BY indexname
    LIMIT 1
  `);
  report.index = index.rows[0] ?? null;

  if (!report.index) {
    report.status = 'BLOCKED_HNSW_INDEX_MISSING';
    await pool.query('ROLLBACK');
  } else {
    const seed = await pool.query(`
      SELECT id::text AS id, content_embedding::text AS vector, source_revision, workspace_revision
      FROM public.codebase_chunk_index
      WHERE content_embedding IS NOT NULL
        AND source_revision IS NOT NULL
      ORDER BY id
      LIMIT 1
    `);
    if (!seed.rows[0]?.vector) {
      report.status = 'BLOCKED_NO_SOURCE_REVISION';
      report.filter = {
        sourceRevision: null,
        workspaceRevision: null,
        applied: false,
        reason: 'Exact/HNSW parity requires a revision-qualified semantic_768 cohort; no source_revision-bound vector is currently available.',
      };
      await pool.query('ROLLBACK');
    } else {
      const seedRow = seed.rows[0];
      report.filter = {
        sourceRevision: seedRow.source_revision ?? null,
        workspaceRevision: seedRow.workspace_revision ?? null,
        applied: true,
        reason: 'Both exact and HNSW queries are restricted to the same source_revision-qualified cohort.',
      };

      const exact = await pool.query(`
        SELECT id::text AS id, (content_embedding <=> $1::halfvec)::float8 AS distance
        FROM public.codebase_chunk_index
        WHERE content_embedding IS NOT NULL
          AND source_revision = $2
        ORDER BY content_embedding <=> $1::halfvec, id
        LIMIT 20
      `, [seedRow.vector, seedRow.source_revision]);
      report.exact = {
        rows: exact.rows.map((row) => ({ id: row.id, distance: Number(row.distance) })),
      };
      report.exact.checksum = checksum(report.exact.rows);

      await pool.query('SET LOCAL enable_seqscan = off');
      await pool.query("SET LOCAL hnsw.ef_search = 40");
      const hnsw = await pool.query(`
        SELECT id::text AS id, (content_embedding <=> $1::halfvec)::float8 AS distance
        FROM public.codebase_chunk_index
        WHERE content_embedding IS NOT NULL
          AND source_revision = $2
        ORDER BY content_embedding <=> $1::halfvec, id
        LIMIT 20
      `, [seedRow.vector, seedRow.source_revision]);
      report.hnsw = {
        rows: hnsw.rows.map((row) => ({ id: row.id, distance: Number(row.distance) })),
      };
      report.hnsw.checksum = checksum(report.hnsw.rows);

      const exactIds = new Set(report.exact.rows.map((row) => row.id));
      const overlap = report.hnsw.rows.filter((row) => exactIds.has(row.id)).length;
      report.recallAtK = report.exact.rows.length ? overlap / report.exact.rows.length : null;
      report.status = 'REPLAY_PROVEN';
      await pool.query('ROLLBACK');
    }
  }
  }
} catch (error) {
  try { await pool.query('ROLLBACK'); } catch {}
  report.status = 'ERROR';
  report.error = error instanceof Error ? error.message : String(error);
} finally {
  await pool.end();
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
}

console.log(JSON.stringify({
  status: report.status,
  index: report.index?.indexname ?? null,
  recallAtK: report.recallAtK,
  reportPath: outPath,
}, null, 2));

if (report.status === 'ERROR') process.exitCode = 1;
