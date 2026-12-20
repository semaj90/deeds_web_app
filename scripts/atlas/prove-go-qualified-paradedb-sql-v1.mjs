import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { resolve, relative, isAbsolute } from 'node:path';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';

// Read the actual Go statement so syntax and scorer substitutions are tested together.
const source = fs.readFileSync('services/go-retrieval-service/main.go', 'utf8');
const output = process.argv.find(arg => arg.startsWith('--output='))?.slice('--output='.length);
if (output && !/^\.tmp\/review\/[\w.-]+\.json$/.test(output)) throw Error('SCRATCH_OUTPUT_REQUIRED');
const handler = source.slice(source.indexOf('func (s *retrievalServer) httpSearchBM25'));
const base = handler.match(/statement := `([\s\S]*?)`/)?.[1]
  ?.replace("ts_rank_cd(c.search_vector, websearch_to_tsquery('english', $1), 32)::float4", 'bm.score')
  .replace('FROM codebase_chunk_index c', 'FROM bm JOIN codebase_chunk_index c ON c.id = bm.id')
  .replace("c.search_vector @@ websearch_to_tsquery('english', $1)", 'TRUE');
const statement = `WITH bm AS MATERIALIZED (SELECT id, paradedb.score(id)::float4 AS score FROM codebase_chunk_index WHERE content @@@ $1 AND (NOT $3::boolean OR (workspace_revision = $4 AND source_ref = ANY($5::text[])))) ${base}`;
if (!base?.includes('bm.score')) throw new Error('SCORER_BINDING_MISSING');
const client = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv()) });
try {
  await client.connect();
  await client.query('BEGIN READ ONLY');
  await client.query("SET LOCAL statement_timeout='20s'");
  const baseline = await client.query(statement, ['PostgreSQL', 20, false, '', [], '{}']);
  const scoped = baseline.rows.filter(r => /^sha256:[a-f0-9]{64}$/.test(r.workspace_revision) &&
    /^sha256:[a-f0-9]{64}$/.test(r.source_revision) && r.source_ref && r.packet_key);
  const currentBytes = r => {
    const file = resolve(r.source_ref), rel = relative(process.cwd(), file);
    if (rel.startsWith('..') || isAbsolute(rel)) return false;
    try { return 'sha256:' + createHash('sha256').update(fs.readFileSync(file)).digest('hex') === r.source_revision; }
    catch { return false; }
  };
  const current = scoped.filter(currentBytes);
  const seed = current[0] ?? scoped[0];
  let qualifiedCount = null, scopePass = null, verifiedContentCount = 0;
  if (seed) {
    const result = await client.query(statement, ['PostgreSQL', 20, true, seed.workspace_revision,
      [seed.source_ref], JSON.stringify({ [seed.source_ref]: seed.source_revision })]);
    qualifiedCount = result.rowCount;
    scopePass = result.rows.every(r => r.source_ref === seed.source_ref && r.source_revision === seed.source_revision && r.workspace_revision === seed.workspace_revision);
    verifiedContentCount = result.rows.filter(r => {
      const prefix = `fullrepo:${r.source_ref}:`;
      const ordinal = r.canonical_chunk_id?.startsWith(prefix) ? r.canonical_chunk_id.slice(prefix.length) : '';
      return /^(0|[1-9][0-9]*)$/.test(ordinal) && r.content_hash_scope === 'chunk' &&
        r.content_hash_algorithm === 'sha256' && r.content_hash_version === 1 &&
        createHash('sha256').update(`${r.source_ref}:${ordinal}:${r.chunk_content ?? ''}`).digest('hex') === r.content_hash?.replace(/^sha256:/, '');
    }).length;
  }
  if (process.argv.includes('--go-live-test')) {
    if (!seed || !verifiedContentCount || !scopePass) throw new Error('QUALIFIED_SCOPE_UNAVAILABLE');
    const test = spawnSync('go', ['test', '-count=1', '-run', '^TestQualifiedParadeDBReadOnlyLive$', '-v', '.'], {
      cwd: 'services/go-retrieval-service', stdio: 'inherit', timeout: 180000,
      env: { ...process.env, ATLAS_TEST_READONLY_DATABASE_URL: resolveDatabaseUrl(loadRepoEnv()),
        ATLAS_TEST_READONLY_RESPONSE_PATH: process.argv.includes('--response') ? `${process.cwd()}/.tmp/review/goal-go-qualified-response-v1.json` : '',
        ATLAS_TEST_READONLY_SCOPE: JSON.stringify({ workspace_revision: seed.workspace_revision,
          source_ref: seed.source_ref, source_revision: seed.source_revision }) }
    });
    if (test.error || test.status !== 0) throw new Error('READONLY_GO_HANDLER_TEST_FAILED');
  }
  const report = { schema: 'atlas.go-qualified-paradedb-sql-proof.v1', readOnly: true,
    statementSha256: createHash('sha256').update(statement).digest('hex'), baselineCount: baseline.rowCount,
    currentLocalSourceByteMatches: current.length, selectedSourceBytesCurrent: seed ? currentBytes(seed) : false,
    finiteScores: baseline.rows.every(r => Number.isFinite(r.score)), qualifiedCount, scopePass, verifiedContentCount,
    qualifiedNonemptyProven: qualifiedCount !== null && qualifiedCount > 0 && scopePass === true && verifiedContentCount === qualifiedCount,
    liveGoDeploymentProven: false, sourceHandlerLiveDatabaseTestPassed: process.argv.includes('--go-live-test') };
  if (output) fs.writeFileSync(output, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify(report));
} finally {
  await client.query('ROLLBACK').catch(() => {});
  await client.end();
}
