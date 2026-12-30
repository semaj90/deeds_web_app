import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';

// Diagnostic census only. The projection planner retains admission authority.
const args = process.argv.slice(2);
const workspace = args.find(x => x.startsWith('--workspace-revision='))?.split('=')[1];
const output = args.find(x => x.startsWith('--output='))?.slice('--output='.length);
const limitArg = args.find(x => x.startsWith('--limit='))?.slice('--limit='.length);
const limit = limitArg === undefined ? null : Number(limitArg);
const pageSizeArg = args.find(x => x.startsWith('--batch-size='))?.slice('--batch-size='.length);
const pageSize = pageSizeArg === undefined ? 1000 : Number(pageSizeArg);
if (limit !== null && (!Number.isSafeInteger(limit) || limit < 1 || limit > 10000)) throw new Error('INVALID_AUDIT_LIMIT');
if (!Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > 5000) throw new Error('INVALID_AUDIT_BATCH_SIZE');
if (!/^sha256:[a-f0-9]{64}$/.test(workspace ?? '')) throw new Error('WORKSPACE_REVISION_REQUIRED');
const { Client } = createRequire(new URL('../../sveltekit-frontend/package.json', import.meta.url))('pg');
const db = new Client({ connectionString: resolveDatabaseUrl(loadRepoEnv()) });
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await db.query("SET LOCAL statement_timeout='30s'");
  const identity = (await db.query("SELECT current_database() AS database, current_setting('transaction_read_only') AS read_only")).rows[0];
  const totals = new Map();
  let cursor = null;
  let examined = 0;
  for (;;) {
  const batchSize = limit === null ? pageSize : Math.min(pageSize, limit - examined);
  const { rows: batchRows } = await db.query(`
    WITH population AS MATERIALIZED (
      SELECT source_id, representation_id, model_revision, content_hash, relative_path, input_truncated,
        input_sha256, embedding_fp32
      FROM public.codebase_chunk_eg2_embeddings
      WHERE representation_id='semantic_768_eg2_trt_rtx_v1'
        AND ($3::uuid IS NULL OR (source_id, model_revision)>($3::uuid,$4::text))
      ORDER BY source_id, model_revision LIMIT $2
    ), classified AS (
      SELECT CASE
        WHEN b.n=0 THEN 'NO_EXACT_WORKSPACE_BINDING'
        WHEN b.n<>1 THEN 'AMBIGUOUS_LINEAGE'
        WHEN e.input_truncated IS TRUE THEN 'TRUNCATED'
        WHEN e.embedding_fp32 IS NULL OR vector_dims(e.embedding_fp32)<>768 THEN 'NO_VALID_FP32'
        WHEN (e.content_hash=c.content_hash AND e.relative_path=c.relative_path) IS NOT TRUE THEN 'CONTENT_MISMATCH'
        WHEN (e.input_sha256 ~ '^[a-f0-9]{64}$' OR e.input_sha256 ~ '^sha256:[a-f0-9]{64}$') IS NOT TRUE THEN 'INVALID_INPUT_DIGEST'
        WHEN e.model_revision IS NULL OR e.model_revision='' THEN 'MISSING_MODEL_REVISION'
        WHEN vector_norm(e.embedding_fp32)=0 THEN 'ZERO_NORM'
        WHEN e.input_truncated IS NOT FALSE THEN 'UNKNOWN_TRUNCATION'
        ELSE 'PRELIMINARY_MATCH' END AS disposition
      FROM population e JOIN public.codebase_chunk_index c ON c.id=e.source_id
      CROSS JOIN LATERAL (
        SELECT count(*) n FROM (
          SELECT l.id FROM public.atlas_packet_chunk_lineage l
          WHERE l.chunk_row_id=c.id AND l.source_ref=c.source_ref AND l.source_revision=c.source_revision
            AND l.canonical_chunk_id=c.chunk_id AND l.revision_status='PROVEN'
            AND l.membership_status IN ('EXACT_SINGLE_MEMBER','EXACT_MULTI_MEMBER')
            -- The primary key identifies one binding per workspace and source. Read
            -- its revision directly to avoid scanning other workspaces for the source.
            AND c.source_revision = (SELECT w.source_revision FROM public.atlas_workspace_source_bindings w
              WHERE w.repo_id='deeds-web-app' AND w.workspace_revision=$1
                AND w.canonical_source_ref=c.source_ref)
          LIMIT 2
        ) matches
      ) b
      WHERE e.representation_id='semantic_768_eg2_trt_rtx_v1'
    ), counts AS (SELECT disposition,count(*)::text AS count FROM classified GROUP BY disposition)
    SELECT (SELECT json_agg(counts ORDER BY disposition) FROM counts) AS counts,
      (SELECT json_build_object('id',source_id,'model',model_revision) FROM population ORDER BY source_id DESC,model_revision DESC LIMIT 1) AS cursor,
      (SELECT count(*)::int FROM population) AS population_count
  `, [workspace, batchSize, cursor?.id ?? null, cursor?.model ?? null]);
  const batch = batchRows[0];
  for (const row of batch.counts ?? []) totals.set(row.disposition, (totals.get(row.disposition) ?? 0) + Number(row.count));
  examined += batch.population_count;
  cursor = batch.cursor;
  if (!cursor || batch.population_count < batchSize || (limit !== null && examined >= limit)) break;
  }
  const rows = [...totals].sort(([a],[b]) => a.localeCompare(b)).map(([disposition,count]) => ({ disposition, count: String(count) }));
  const classifiedCount = [...totals.values()].reduce((sum, n) => sum + n, 0);
  if (classifiedCount !== examined) throw new Error('AUDIT_POPULATION_COUNT_MISMATCH');
  const populationCount = limit === null ? Number((await db.query(`SELECT count(*) AS n FROM public.codebase_chunk_eg2_embeddings
    WHERE representation_id='semantic_768_eg2_trt_rtx_v1'`)).rows[0].n) : null;
  if (populationCount !== null && populationCount !== examined) throw new Error('AUDIT_CURSOR_COVERAGE_MISMATCH');
  const canonicalPopulation = limit === null ? (await db.query(`
    SELECT count(*)::text AS total,
      count(*) FILTER (WHERE EXISTS (SELECT 1 FROM public.codebase_chunk_eg2_embeddings e
        WHERE e.source_id=c.id AND e.representation_id='semantic_768_eg2_trt_rtx_v1'))::text AS with_representation,
      count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM public.codebase_chunk_eg2_embeddings e
        WHERE e.source_id=c.id AND e.representation_id='semantic_768_eg2_trt_rtx_v1'))::text AS without_representation
    FROM public.codebase_chunk_index c
  `)).rows[0] : null;
  if (canonicalPopulation && Number(canonicalPopulation.total) !==
      Number(canonicalPopulation.with_representation) + Number(canonicalPopulation.without_representation)) {
    throw new Error('AUDIT_CANONICAL_COUNT_MISMATCH');
  }
  // Independent dimensions can overlap the first-failure dispositions above.
  const representationIntegrity = limit === null ? (await db.query(`
    SELECT count(*)::text AS rows,
      count(*) FILTER (WHERE c.id IS NULL)::text AS orphan,
      count(*) FILTER (WHERE e.embedding_fp32 IS NULL)::text AS null_vector,
      count(*) FILTER (WHERE e.embedding_fp32 IS NOT NULL AND vector_dims(e.embedding_fp32)<>768)::text AS wrong_dimension,
      count(*) FILTER (WHERE e.input_truncated IS TRUE)::text AS truncated,
      count(*) FILTER (WHERE c.id IS NOT NULL AND (e.content_hash=c.content_hash AND e.relative_path=c.relative_path) IS NOT TRUE)::text AS content_or_path_mismatch,
      count(*) FILTER (WHERE (e.input_sha256 ~ '^[a-f0-9]{64}$' OR e.input_sha256 ~ '^sha256:[a-f0-9]{64}$') IS NOT TRUE)::text AS invalid_digest,
      count(*) FILTER (WHERE e.model_revision IS NULL OR e.model_revision='')::text AS missing_model_revision
    FROM public.codebase_chunk_eg2_embeddings e LEFT JOIN public.codebase_chunk_index c ON c.id=e.source_id
    WHERE e.representation_id='semantic_768_eg2_trt_rtx_v1'
  `)).rows[0] : null;
  if (representationIntegrity && Number(representationIntegrity.rows) !== populationCount) {
    throw new Error('AUDIT_INTEGRITY_COUNT_MISMATCH');
  }
  await db.query('ROLLBACK');
  const report = { schema: 'atlas.eg2-workspace-coverage.v1', workspaceRevision: workspace, identity, rows,
    scope: limit === null ? 'FULL_POPULATION' : 'ORDERED_PREFIX_DIAGNOSTIC', limit, pageSize, examined, populationCount,
    canonicalPopulation, representationIntegrity,
    writesPerformed: false, admissionQualified: false };
  const json = JSON.stringify(report, null, 2);
  if (output) writeFileSync(output, json, { flag: 'wx' });
  console.log(json);
} finally {
  await db.query('ROLLBACK').catch(() => {});
  await db.end();
}
