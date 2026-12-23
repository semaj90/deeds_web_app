import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import pg from 'pg';
import { REPO_ROOT, loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';
import { readContainedSourceBytesV1 } from './lib/eg2-write-authority-guard-v1.mjs';
import { validateCurrentSourceAuthorityInputsV1 } from './lib/current-source-lineage-readback-v1.mjs';
const sha = b => 'sha256:' + createHash('sha256').update(b).digest('hex');
const read = p => readFileSync(p);
const json = b => JSON.parse(b.toString('utf8'));
const report = json(read('.tmp/review/wave35-symbol-source-authority-v1.json'));
const input = read('.tmp/review/wave35-symbol-reconciliation-canaries-v1.json');
const admissionBytes = read('docs/reports/workspace-revision-tournament-admission-v1.json');
const admission = json(admissionBytes);
const preflightBytes = read(admission.preflightPath), manifestBytes = read(admission.manifestPath);
const authority = validateCurrentSourceAuthorityInputsV1({ admission, preflight:json(preflightBytes),
  manifest:json(manifestBytes), admissionReceiptSha256:sha(admissionBytes),
  preflightSha256:sha(preflightBytes), manifestSha256:sha(manifestBytes) });
if (!authority.valid || report.admittedWorkspace !== authority.workspaceRevision ||
  report.admissionSha256 !== sha(admissionBytes) || report.manifestSha256 !== sha(manifestBytes) ||
  report.inputSha256 !== sha(input)) throw Error('AUTHORITY_OR_INPUT_MISMATCH');
const candidates = json(input).proposals, sources = json(manifestBytes).sources;
if (candidates.length !== report.results.length || candidates.length !== 8) throw Error('SCOPE');
let verified = 0;
const db = new pg.Client({ connectionString:resolveDatabaseUrl(loadRepoEnv()), connectionTimeoutMillis:5000 });
await db.connect();
try {
await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
await db.query("SET LOCAL statement_timeout = '15s'");
for (const [i,c] of candidates.entries()) {
  const r = report.results[i], bytes = readContainedSourceBytesV1(REPO_ROOT,c.sourceRef);
  const matches = sources.filter(s => s.repositoryId === 'repo:root' && s.sourceRef === c.sourceRef);
  const spanValid = Number.isSafeInteger(c.byteStart) && Number.isSafeInteger(c.byteEnd)
    && c.byteStart >= 0 && c.byteEnd > c.byteStart && c.byteEnd <= bytes.length;
  const exact = spanValid && sha(bytes) === c.sourceRevision && sha(bytes.subarray(c.byteStart,c.byteEnd)).slice(7) === c.hash;
  const manifestExact = exact && matches.length === 1 && matches[0].sourceRevision === c.sourceRevision
    && matches[0].contentDigest === c.sourceRevision.slice(7);
  for (const [workspace, recorded] of [[report.admittedWorkspace,r.admittedBinding],[report.selectedWorkspace,r.selectedBinding]]) {
    const rows = (await db.query(`SELECT source_revision,content_digest,byte_length,binding_checksum,producer_revision
      FROM public.atlas_workspace_source_bindings WHERE repo_id=$1 AND canonical_source_ref=$2
      AND workspace_revision=$3 LIMIT 129`, ['deeds-web-app',c.sourceRef,workspace])).rows;
    const b = rows[0];
    const expected = b && sha(['deeds-web-app',workspace,c.sourceRef,c.sourceRevision,
      c.sourceRevision.slice(7),bytes.length,b.producer_revision].join(':')).slice(7);
    const valid = exact && rows.length === 1 && b.source_revision === c.sourceRevision
      && b.content_digest?.replace(/^sha256:/,'') === c.sourceRevision.slice(7)
      && Number(b.byte_length) === bytes.length && Boolean(b.producer_revision) && b.binding_checksum === expected;
    if (recorded.count !== rows.length || recorded.verified !== valid) throw Error('BINDING_MISMATCH:' + i);
  }
  const chunks = (await db.query(`SELECT count(*)::int n FROM public.codebase_chunk_index
    WHERE source_ref=$1 AND source_revision=$2 AND workspace_revision=$3`,
    [c.sourceRef,c.sourceRevision,report.admittedWorkspace])).rows[0].n;
  if (chunks !== r.admittedWorkspaceChunkCount) throw Error('CHUNK_COUNT_MISMATCH:' + i);
  if (r.sourceRef !== c.sourceRef || r.stableSymbolId !== c.stableSymbolId || r.symbolVersionId !== c.symbolVersionId ||
    r.sourceVerified !== exact || r.manifestVerified !== manifestExact ||
    r.sourceBindingQualified !== (manifestExact && r.admittedBinding.verified) ||
    r.casEligible !== false || r.currentWorkspaceAuthorityEstablished !== false) throw Error('ROW_MISMATCH:' + i);
  if (manifestExact) verified++;
}
if (report.canonicalAuthority !== false || report.productionAdmission !== false || report.writesPerformed !== false)
  throw Error('AUTHORITY_ESCALATION');
} finally { try { await db.query('ROLLBACK'); } finally { await db.end(); } }
console.log(JSON.stringify({ sourceAndManifestVerified:verified, rows:candidates.length,
  databaseBindingReadback:'PASS', reportSha256:sha(read('.tmp/review/wave35-symbol-source-authority-v1.json')) }));
