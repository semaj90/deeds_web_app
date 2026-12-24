// Read-only population counts. These are SQL coverage counts, not admission.
import pg from 'pg';
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { resolve, relative, isAbsolute } from 'node:path';
import { execFileSync } from 'node:child_process';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';

// `--daily` picks a new timestamped name, because the receipt is never overwritten.
const output = process.argv[2] === '--daily'
  ? `.tmp/review/eg2-population-daily-${new Date().toISOString().replace(/[:.]/g, '-')}.json`
  : process.argv[2];
if (!output) throw new Error('OUTPUT_REQUIRED');
const rel = relative(resolve('.tmp/review'), resolve(output));
if (rel.startsWith('..') || isAbsolute(rel)) throw new Error('OUTPUT_OUTSIDE_REVIEW');
const db = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)),
  options: '-c default_transaction_read_only=on -c statement_timeout=30000' });
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const identity = (await db.query("SELECT current_database() database, current_setting('transaction_read_only') read_only")).rows[0];
  if (identity.database !== 'legal_ai_db' || identity.read_only !== 'on') throw new Error('DATABASE_SCOPE_INVALID');
  const population = (await db.query(`SELECT count(*)::int total,
    count(*) FILTER (WHERE content_embedding_768 IS NOT NULL)::int legacy_dense_present
    FROM public.codebase_chunk_index`)).rows[0];
  const representations = (await db.query(`SELECT e.representation_id, e.model_revision,
    count(*)::int rows, count(*) FILTER (WHERE e.embedding_fp32 IS NOT NULL)::int fp32_present,
    count(*) FILTER (WHERE e.input_truncated IS TRUE)::int truncated,
    count(*) FILTER (WHERE e.input_sha256 ~ '^[0-9a-f]{64}$')::int input_digest_shaped,
    count(*) FILTER (WHERE c.id IS NULL)::int orphan_source
    FROM public.codebase_chunk_eg2_embeddings e
    LEFT JOIN public.codebase_chunk_index c ON c.id=e.source_id
    GROUP BY e.representation_id,e.model_revision ORDER BY e.representation_id,e.model_revision`)).rows;
  const report = { schema: 'atlas.eg2-population-readback.v1', identity,
    head: execFileSync('git', ['rev-parse', 'HEAD'], {encoding:'utf8'}).trim(),
    population, representations, writesPerformed: false,
    limitation: 'Presence and digest shape do not establish verified source lineage or admission.' };
  await db.query('ROLLBACK');
  const text = JSON.stringify(report, null, 2);
  writeFileSync(output, text, {flag:'wx'});
  console.log(JSON.stringify({ ...report, sha256: createHash('sha256').update(text).digest('hex') }));
} catch (error) {
  try { await db.query('ROLLBACK'); } catch {}
  throw error;
} finally { await db.end(); }
