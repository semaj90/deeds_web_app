import pg from 'pg';
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { loadRepoEnv, resolveDatabaseUrl, REPO_ROOT } from './connection-config.mjs';
import { readContainedSourceBytesV1 } from './lib/eg2-write-authority-guard-v1.mjs';
const sha = b => createHash('sha256').update(b).digest('hex');
const raw = readFileSync('.tmp/review/wave35-typescript-symbol-observations-v1.json');
const input = JSON.parse(raw);
const candidates = input.results.flatMap(r => r.declarations.map(d => ({
  sourceRef: r.sourceRef, sourceRevision: r.sourceRevision, workspaceRevision: r.workspaceRevision,
  byteStart: d.byteStart, byteEnd: d.byteEnd, hash: d.sha256, name: d.name
})));
const db = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv()), connectionTimeoutMillis: 5000,
  statement_timeout: 15000 });
const proposals = [], refused = { ambiguous: 0, inactive: 0, sourceDrift: 0 };
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  for (let i = 0; i < candidates.length && proposals.length < 8; i += 128) {
    const batch = candidates.slice(i, i + 128);
    const rows = (await db.query(`SELECT x.ordinality::int n, v.symbol_version_id, v.stable_symbol_id,
      v.workspace_revision, r.status FROM jsonb_array_elements($1::jsonb) WITH ORDINALITY x(j,ordinality)
      JOIN public.atlas_symbol_versions v ON v.source_ref=x.j->>'sourceRef'
        AND v.source_revision=x.j->>'sourceRevision' AND v.byte_start=(x.j->>'byteStart')::bigint
        AND v.byte_end=(x.j->>'byteEnd')::bigint
        AND v.declaration_hash IN (x.j->>'hash','sha256:'||(x.j->>'hash'))
      JOIN public.atlas_symbol_registry r ON r.stable_symbol_id=v.stable_symbol_id
      ORDER BY x.ordinality,v.symbol_version_id`, [JSON.stringify(batch)])).rows;
    for (const [n, matches] of Map.groupBy(rows, r => r.n)) {
      if (proposals.length === 8) break;
      if (matches.length !== 1) { refused.ambiguous++; continue; }
      const m = matches[0], c = batch[n - 1];
      if (m.status !== 'active') { refused.inactive++; continue; }
      const bytes = readContainedSourceBytesV1(REPO_ROOT, c.sourceRef);
      if ('sha256:' + sha(bytes) !== c.sourceRevision || sha(bytes.subarray(c.byteStart,c.byteEnd)) !== c.hash) {
        refused.sourceDrift++; continue;
      }
      proposals.push({ ...c, stableSymbolId: m.stable_symbol_id, symbolVersionId: m.symbol_version_id,
        historicalWorkspaceRevision: m.workspace_revision, targetWorkspaceRevision: c.workspaceRevision,
        status: 'SOURCE_MATCH_WORKSPACE_REVIEW_REQUIRED' });
    }
  }
  await db.query('ROLLBACK');
} finally { await db.end(); }
const report = { schema: 'atlas.wave35.symbol-reconciliation-canaries.v1', inputSha256: sha(raw),
  proposals, refused, proposalSha256: sha(JSON.stringify(proposals)), admission: false,
  canonicalAuthority: false, writesPerformed: false };
writeFileSync('.tmp/review/wave35-symbol-reconciliation-canaries-v1.json', JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({ proposals: proposals.length, refused, admission: false }));
