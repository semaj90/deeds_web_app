import pg from 'pg';
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';

const sha = x => createHash('sha256').update(x).digest('hex');
const output = process.argv[2];
if (!/^\.tmp\/review\/[\w.-]+\.json$/.test(output ?? '')) throw Error('REVIEW_OUTPUT_REQUIRED');
const db = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv()), connectionTimeoutMillis: 5000,
  statement_timeout: 30000, application_name: 'atlas-convergence-receipt-readonly' });
await db.connect();
let identity, counts, modelGroups, eventCensus, outcomeCensus;
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  identity = (await db.query("SELECT current_database() database, current_setting('transaction_read_only') read_only, current_setting('server_version') version")).rows[0];
  if (identity.read_only !== 'on' || identity.database !== 'legal_ai_db') throw Error('DATABASE_SCOPE_INVALID');
  counts = (await db.query(`SELECT count(*)::text total,
    count(*) FILTER (WHERE content_embedding_768 IS NOT NULL)::text populated,
    count(*) FILTER (WHERE content_embedding_768 IS NULL AND length(btrim(coalesce(content,''))) > 0)::text nonempty_missing,
    count(*) FILTER (WHERE content_embedding_768 IS NULL AND length(btrim(coalesce(content,''))) = 0)::text empty_missing
    FROM public.codebase_chunk_index`)).rows[0];
  modelGroups = (await db.query(`SELECT embedding_model, count(*)::text count FROM public.codebase_chunk_index
    WHERE content_embedding_768 IS NOT NULL GROUP BY 1 ORDER BY count(*) DESC`)).rows;
  eventCensus = (await db.query(`SELECT count(*)::text total,
    count(DISTINCT query_hash)::text distinct_query_hashes,
    count(*) FILTER (WHERE query_hash IS NOT NULL AND query_hash <> '')::text with_query_hash,
    count(*) FILTER (WHERE ranked_list_id IS NOT NULL)::text with_ranked_list,
    count(*) FILTER (WHERE event_type = 'exposed')::text exposed,
    count(*) FILTER (WHERE event_type <> 'exposed')::text other
    FROM public.recommendation_events`)).rows[0];
  outcomeCensus = (await db.query(`SELECT count(*)::text total,
    count(*) FILTER (WHERE downstream_success IS NOT NULL)::text with_success
    FROM public.atlas_recommendation_outcome_receipts`)).rows[0];
} finally {
  await db.query('ROLLBACK');
  await db.end();
}
const services = {};
for (const port of [8094, 8095, 8098, 8100, 18094]) {
  try {
    const r = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(4000) });
    const body = await r.json();
    services[port] = { http: r.status, status: body.status ?? null, readiness: body.readiness_state ?? null,
      codebaseSearch: body.codebase_search ?? null, eg2Search: body.eg2_search ?? null,
      providers: body.providers ?? null };
  } catch { services[port] = { reachable: false }; }
}
const head = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
const status = execFileSync('git', ['status', '--porcelain=v1', '-z', '--untracked-files=normal']);
const report = { schema: 'atlas.parent-atlas-readonly-convergence.v1', observedAt: new Date().toISOString(),
  head, worktreeStatusSha256: sha(status), workspaceRevisionVerified: false, identity, counts, modelGroups,
  eventCensus, outcomeCensus, reviewedRelevanceLabelsVerified: false,
  services, representationAdmissionProven: false, gpuExecutionProven: false, datastoreWrites: false,
  limitations: ['Column population and model labels do not establish EG2 lineage.', 'Health does not prove retrieval or GPU execution.',
    'Git status digest is not a source-byte workspace revision.'] };
const bytes = Buffer.from(JSON.stringify(report, null, 2) + '\n');
writeFileSync(output, bytes, { flag: 'wx' });
console.log(JSON.stringify({ output, sha256: sha(bytes), counts, go: services[8100]?.codebaseSearch }));
