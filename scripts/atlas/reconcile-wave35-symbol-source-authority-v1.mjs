import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl, REPO_ROOT } from './connection-config.mjs';
import { readContainedSourceBytesV1 } from './lib/eg2-write-authority-guard-v1.mjs';
import { validateCurrentSourceAuthorityInputsV1 } from './lib/current-source-lineage-readback-v1.mjs';
import { resolveCurrentWorkspaceFrameV1 } from './lib/current-workspace-frame-selector-v1.mjs';

const sha = b => 'sha256:' + createHash('sha256').update(b).digest('hex');
const read = p => readFileSync(p);
const parse = b => JSON.parse(b.toString('utf8'));
const admissionBytes = read('docs/reports/workspace-revision-tournament-admission-v1.json');
const admission = parse(admissionBytes);
const preflightBytes = read(admission.preflightPath), manifestBytes = read(admission.manifestPath);
const authority = validateCurrentSourceAuthorityInputsV1({ admission, preflight: parse(preflightBytes),
  manifest: parse(manifestBytes), admissionReceiptSha256: sha(admissionBytes),
  preflightSha256: sha(preflightBytes), manifestSha256: sha(manifestBytes) });
if (!authority.valid) throw Error('SOURCE_AUTHORITY_INVALID');
const manifest = parse(manifestBytes);
const sources = new Map();
for (const s of manifest.sources.filter(s => s.repositoryId === 'repo:root')) {
  if (sources.has(s.sourceRef)) throw Error('DUPLICATE_MANIFEST_SOURCE');
  sources.set(s.sourceRef, s);
}
const input = read('.tmp/review/wave35-symbol-reconciliation-canaries-v1.json');
const candidates = parse(input).proposals;
if (!Array.isArray(candidates) || candidates.length !== 8) throw Error('SCOPE');
const selected = resolveCurrentWorkspaceFrameV1({ root: REPO_ROOT, argv: [], env: {} }).selectedWorkspaceRevision;
const repo = 'deeds-web-app';
const db = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv()), connectionTimeoutMillis: 5000 });
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await db.query("SET LOCAL statement_timeout = '15s'");
  const results = [];
  for (const c of candidates) {
    const bytes = readContainedSourceBytesV1(REPO_ROOT, c.sourceRef);
    const revision = sha(bytes);
    const validSpan = Number.isSafeInteger(c.byteStart) && Number.isSafeInteger(c.byteEnd)
      && c.byteStart >= 0 && c.byteEnd > c.byteStart && c.byteEnd <= bytes.length
      && sha(bytes.subarray(c.byteStart, c.byteEnd)).slice(7) === c.hash;
    const sourceVerified = revision === c.sourceRevision && validSpan;
    const member = sources.get(c.sourceRef);
    const manifestVerified = sourceVerified && member?.sourceRevision === revision
      && member?.contentDigest === revision.slice(7);
    const bindings = (await db.query(`SELECT workspace_revision,source_revision,content_digest,byte_length,
      binding_checksum,producer_revision FROM public.atlas_workspace_source_bindings
      WHERE repo_id=$1 AND canonical_source_ref=$2 AND workspace_revision=ANY($3::text[]) LIMIT 129`,
      [repo,c.sourceRef,[...new Set([authority.workspaceRevision,selected])]])).rows;
    if (bindings.length > 128) throw Error('BINDING_LIMIT');
    function checkBinding(workspace) {
      const rows = bindings.filter(b => b.workspace_revision === workspace);
      const b = rows[0];
      const digest = b?.content_digest?.replace(/^sha256:/,'');
      const expected = b && sha([repo,workspace,c.sourceRef,revision,revision.slice(7),bytes.length,b.producer_revision].join(':')).slice(7);
      return { count: rows.length, verified: sourceVerified && rows.length === 1 && b.source_revision === revision
        && digest === revision.slice(7) && Number(b.byte_length) === bytes.length
        && Boolean(b.producer_revision) && b.binding_checksum === expected };
    }
    const admitted = checkBinding(authority.workspaceRevision);
    const selector = checkBinding(selected);
    const chunks = (await db.query(`SELECT count(*)::int n FROM public.codebase_chunk_index
      WHERE source_ref=$1 AND source_revision=$2 AND workspace_revision=$3`,
      [c.sourceRef,revision,authority.workspaceRevision])).rows[0].n;
    results.push({ sourceRef:c.sourceRef, stableSymbolId:c.stableSymbolId, symbolVersionId:c.symbolVersionId,
      sourceVerified, manifestVerified, admittedBinding:admitted, selectedBinding:selector,
      admittedWorkspaceChunkCount:chunks, sourceBindingQualified:manifestVerified && admitted.verified,
      currentWorkspaceAuthorityEstablished:false, casEligible:false });
  }
  await db.query('ROLLBACK');
  const report = { schema:'atlas.wave35.symbol-source-authority.v1', inputSha256:sha(input),
    admissionSha256:sha(admissionBytes), manifestSha256:sha(manifestBytes), admissionScope:authority.admissionScope,
    admittedWorkspace:authority.workspaceRevision, selectedWorkspace:selected, results,
    blocker:'CURRENT_WORKSPACE_AUTHORITY_AND_CANONICAL_CHUNK_BINDINGS_UNPROVEN',
    canonicalAuthority:false, productionAdmission:false, writesPerformed:false };
  writeFileSync('.tmp/review/wave35-symbol-source-authority-v1.json', JSON.stringify(report,null,2)+'\n', { flag:'wx' });
  console.log(JSON.stringify({ candidates:results.length, sourceVerified:results.filter(r=>r.sourceVerified).length,
    admittedSourceBindings:results.filter(r=>r.sourceBindingQualified).length,
    selectorBindings:results.filter(r=>r.selectedBinding.verified).length,
    admittedChunks:results.reduce((n,r)=>n+r.admittedWorkspaceChunkCount,0) }));
} finally {
  try { await db.query('ROLLBACK'); } finally { await db.end(); }
}
