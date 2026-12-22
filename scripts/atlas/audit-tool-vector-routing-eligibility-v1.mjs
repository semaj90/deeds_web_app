import pg from 'pg';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';

const output = process.argv[2];
if (!/^\.tmp\/review\/[\w.-]+\.json$/.test(output ?? '')) throw Error('NEW_SCRATCH_OUTPUT_REQUIRED');
const db = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)),
  connectionTimeoutMillis: 5000, options: '-c default_transaction_read_only=on -c statement_timeout=15000' });
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const identity = (await db.query("SELECT current_database() AS database, current_setting('transaction_read_only') AS read_only")).rows[0];
  if (identity.database !== 'legal_ai_db' || identity.read_only !== 'on') throw Error('DATABASE_PROFILE_MISMATCH');
  const columns = (await db.query(`SELECT column_name, data_type, udt_name FROM information_schema.columns
    WHERE table_schema='public' AND table_name='atlas_tool_manifest_vectors_v1' ORDER BY ordinal_position`)).rows;
  const names = new Set(columns.map(c => c.column_name));
  const groups = names.has('recipe_revision') && names.has('embedding')
    ? (await db.query(`SELECT recipe_revision, vector_dims(embedding) AS dimensions, count(*)::int AS rows
       FROM public.atlas_tool_manifest_vectors_v1 GROUP BY recipe_revision, vector_dims(embedding)
       ORDER BY recipe_revision NULLS FIRST, dimensions`)).rows : [];
  await db.query('ROLLBACK');
  const report = { schema: 'atlas.tool-vector-routing-eligibility.v1', identity, columns, groups,
    queryRecipeCompatibility: 'NOT_PROVEN', semanticRoutingEnabled: false, writesPerformed: false,
    note: 'Dimensions and recipe labels alone cannot establish EG2 model, source, or schema compatibility.' };
  const bytes = JSON.stringify(report, null, 2) + '\n';
  fs.writeFileSync(output, bytes, { flag: 'wx' });
  console.log(JSON.stringify({ groups, sha256: createHash('sha256').update(bytes).digest('hex') }));
} finally {
  await db.query('ROLLBACK').catch(() => {});
  await db.end();
}
