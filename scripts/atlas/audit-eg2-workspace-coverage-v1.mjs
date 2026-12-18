import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';

// Diagnostic census only. The projection planner retains admission authority.
const args = process.argv.slice(2);
const workspace = args.find(x => x.startsWith('--workspace-revision='))?.split('=')[1];
const output = args.find(x => x.startsWith('--output='))?.slice('--output='.length);
if (!/^sha256:[a-f0-9]{64}$/.test(workspace ?? '')) throw new Error('WORKSPACE_REVISION_REQUIRED');
const { Client } = createRequire(new URL('../../sveltekit-frontend/package.json', import.meta.url))('pg');
const db = new Client({ connectionString: resolveDatabaseUrl(loadRepoEnv()) });
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await db.query("SET LOCAL statement_timeout='30s'");
  const identity = (await db.query("SELECT current_database() AS database, current_setting('transaction_read_only') AS read_only")).rows[0];
  const { rows } = await db.query(`
    WITH bound AS MATERIALIZED (
      SELECT l.chunk_row_id, l.source_ref, l.source_revision, l.canonical_chunk_id, count(DISTINCT l.id) AS n
      FROM public.atlas_workspace_source_bindings b
      JOIN public.atlas_packet_chunk_lineage l ON l.source_ref=b.canonical_source_ref AND l.source_revision=b.source_revision
      WHERE b.repo_id='deeds-web-app' AND b.workspace_revision=$1 AND l.revision_status='PROVEN'
        AND l.membership_status IN ('EXACT_SINGLE_MEMBER','EXACT_MULTI_MEMBER')
      GROUP BY l.chunk_row_id,l.source_ref,l.source_revision,l.canonical_chunk_id
    ), classified AS (
      SELECT CASE
        WHEN b.chunk_row_id IS NULL THEN 'NO_EXACT_WORKSPACE_BINDING'
        WHEN b.n<>1 THEN 'AMBIGUOUS_LINEAGE'
        WHEN e.input_truncated IS TRUE THEN 'TRUNCATED'
        WHEN e.embedding_fp32 IS NULL OR vector_dims(e.embedding_fp32)<>768 THEN 'NO_VALID_FP32'
        WHEN (e.content_hash=c.content_hash AND e.relative_path=c.relative_path) IS NOT TRUE THEN 'CONTENT_MISMATCH'
        WHEN (e.input_sha256 ~ '^[a-f0-9]{64}$' OR e.input_sha256 ~ '^sha256:[a-f0-9]{64}$') IS NOT TRUE THEN 'INVALID_INPUT_DIGEST'
        WHEN e.model_revision IS NULL OR e.model_revision='' THEN 'MISSING_MODEL_REVISION'
        WHEN vector_norm(e.embedding_fp32)=0 THEN 'ZERO_NORM'
        WHEN e.input_truncated IS NOT FALSE THEN 'UNKNOWN_TRUNCATION'
        ELSE 'PRELIMINARY_MATCH' END AS disposition
      FROM public.codebase_chunk_eg2_embeddings e JOIN public.codebase_chunk_index c ON c.id=e.source_id
      LEFT JOIN bound b ON b.chunk_row_id=c.id AND b.source_ref=c.source_ref
        AND b.source_revision=c.source_revision AND b.canonical_chunk_id=c.chunk_id
      WHERE e.representation_id='semantic_768_eg2_trt_rtx_v1'
    ) SELECT disposition,count(*)::text AS count FROM classified GROUP BY disposition ORDER BY disposition
  `, [workspace]);
  await db.query('ROLLBACK');
  const report = { schema: 'atlas.eg2-workspace-coverage.v1', workspaceRevision: workspace, identity, rows,
    writesPerformed: false, admissionQualified: false };
  const json = JSON.stringify(report, null, 2);
  if (output) writeFileSync(output, json, { flag: 'wx' });
  console.log(json);
} finally {
  await db.query('ROLLBACK').catch(() => {});
  await db.end();
}
