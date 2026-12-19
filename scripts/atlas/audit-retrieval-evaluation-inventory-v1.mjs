import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';

const output = process.argv[2];
if (!/^\.tmp\/review\/[\w.-]+\.json$/.test(output ?? '')) throw new Error('REVIEW_OUTPUT_REQUIRED');
const { Client } = createRequire(new URL('../../sveltekit-frontend/package.json', import.meta.url))('pg');
const db = new Client({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)),
  options: '-c default_transaction_read_only=on', connectionTimeoutMillis: 5000 });
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await db.query("SET LOCAL statement_timeout='15s'");
  const identity = (await db.query("SELECT current_database() database, current_setting('transaction_read_only') read_only")).rows[0];
  if (identity.read_only !== 'on') throw new Error('READ_ONLY_REQUIRED');
  const traces = (await db.query(`SELECT count(*)::int rows, count(DISTINCT query_hash)::int distinct_query_hashes,
    count(*) FILTER (WHERE result_count > 0)::int with_results,
    count(*) FILTER (WHERE error IS NOT NULL)::int errors FROM atlas_retrieval_eval_times`)).rows[0];
  const queries = (await db.query(`SELECT count(*)::int rows, count(DISTINCT query)::int distinct_query_texts
    FROM evaluation_queries`)).rows[0];
  const fields = (await db.query(`SELECT key, count(*)::int n FROM atlas_retrieval_eval_times
    CROSS JOIN LATERAL jsonb_object_keys(CASE WHEN jsonb_typeof(payload)='object' THEN payload ELSE '{}'::jsonb END) key
    GROUP BY key ORDER BY key`)).rows;
  const tables = (await db.query(`SELECT table_name FROM information_schema.tables WHERE table_schema='public'
    AND table_name ~ '(relevance.*(judg|review)|retrieval.*(judg|label)|golden.*(judg|review))' ORDER BY 1`)).rows.map(r => r.table_name);
  await db.query('ROLLBACK');
  const report = { schema: 'atlas.retrieval-evaluation-inventory.v1', identity, traces, queries, payloadFields: fields,
    possibleReviewTables: tables, required: { realQueryTraces: 500, independentlyReviewedLabels: 200 },
    qualifiedTraceCount: null, qualifiedLabelCount: null, productionAdmission: false, writesPerformed: false,
    limitations: ['Row counts and distinct hashes do not establish real-query provenance or independent judgments.',
      'Review sources require separate identity, revision and reviewer verification.'] };
  const bytes = JSON.stringify(report, null, 2);
  writeFileSync(output, bytes, { flag: 'wx' });
  console.log(JSON.stringify({ output, sha256: createHash('sha256').update(bytes).digest('hex'), traces, queries }));
} finally {
  await db.query('ROLLBACK').catch(() => {});
  await db.end();
}
