import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl, REPO_ROOT } from './connection-config.mjs';
import { readContainedSourceBytesV1 } from './lib/eg2-write-authority-guard-v1.mjs';
const sha = b => createHash('sha256').update(b).digest('hex');
const raw = readFileSync('.tmp/review/wave35-symbol-reconciliation-canaries-v1.json'), p = JSON.parse(raw);
if (!p.proposals.length || p.proposals.length > 8 || sha(JSON.stringify(p.proposals)) !== p.proposalSha256 ||
    p.admission || p.writesPerformed) throw Error('PROPOSAL_BINDING');
const db = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv()), connectionTimeoutMillis: 5000,
  statement_timeout: 15000 });
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  for (const c of p.proposals) {
    const bytes = readContainedSourceBytesV1(REPO_ROOT, c.sourceRef);
    if ('sha256:' + sha(bytes) !== c.sourceRevision || sha(bytes.subarray(c.byteStart,c.byteEnd)) !== c.hash)
      throw Error('SOURCE_DRIFT');
    const rows = (await db.query('SELECT v.stable_symbol_id,v.workspace_revision,v.source_ref,v.source_revision,v.byte_start,v.byte_end,v.declaration_hash,r.status FROM public.atlas_symbol_versions v JOIN public.atlas_symbol_registry r ON r.stable_symbol_id=v.stable_symbol_id WHERE v.symbol_version_id=$1', [c.symbolVersionId])).rows;
    const v = rows[0];
    if (rows.length !== 1 || v.stable_symbol_id !== c.stableSymbolId || v.workspace_revision !== c.historicalWorkspaceRevision ||
        v.source_ref !== c.sourceRef || v.source_revision !== c.sourceRevision || Number(v.byte_start) !== c.byteStart ||
        Number(v.byte_end) !== c.byteEnd || ![c.hash, 'sha256:' + c.hash].includes(v.declaration_hash) ||
        v.status !== 'active') throw Error('REGISTRY_DRIFT');
  }
  await db.query('ROLLBACK');
} finally { await db.end(); }
const result = { schema: 'atlas.wave35.symbol-reconciliation-readback.v1', proposalSha256: sha(raw),
  verified: p.proposals.length, workspaceAdmission: false, canonicalAuthority: false, writesPerformed: false,
  note: 'Exact source and historical symbol identity verified. Workspace rebinding requires independent authority.' };
writeFileSync('.tmp/review/wave35-symbol-reconciliation-readback-v1.json', JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify(result));
