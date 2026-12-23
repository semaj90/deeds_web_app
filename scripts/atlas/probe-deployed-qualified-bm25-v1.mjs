import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { resolve, relative, isAbsolute } from 'node:path';
import { createHash } from 'node:crypto';
import { loadRepoEnv, REPO_ROOT } from './connection-config.mjs';
import { assessQualifiedBm25ResponseV1 } from './lib/qualified-bm25-response-v1.mjs';

const args = process.argv.slice(2);
const responseArg = args.find(arg => arg.startsWith('--response='));
const responsePath = responseArg?.slice('--response='.length);
if (responseArg && !/^\.tmp\/review\/[\w.-]+\.json$/.test(responsePath ?? '')) throw Error('RESPONSE_PATH_INVALID');
const [input, output, query = 'PostgreSQL', sourceRef, historicalAudit] = args.filter(arg => !arg.startsWith('--response='));
if (!input || !/^\.tmp\/review\/[\w.-]+\.json$/.test(output ?? '')) throw Error('USAGE_INPUT_OUTPUT');
if (responsePath === output) throw Error('RESPONSE_PATH_COLLISION');
if (!query.trim() || query.length > 300) throw Error('QUERY_INVALID');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const receipt = JSON.parse(readFileSync(input, 'utf8'));
let seed = receipt.results?.[0];
let diagnosticScope = false;
if (receipt.schema === 'atlas.wave35.bm25-diagnostic-scope.v1') {
  if (!/^\.tmp\/review\/[\w.-]+\.json$/.test(receipt.auditPath ?? '') || receipt.canonicalAuthority !== false)
    throw Error('DIAGNOSTIC_SCOPE_INVALID');
  const auditBytes = readFileSync(receipt.auditPath);
  if (hash(auditBytes) !== receipt.auditSha256) throw Error('DIAGNOSTIC_AUDIT_DIGEST');
  const audit = JSON.parse(auditBytes);
  const matches = audit.observations?.filter(row => row.source_ref === seed?.source_ref
    && row.source_revision === seed?.source_revision && row.sourceMatches === true && row.requested_bindings === 1);
  if (audit.schema !== 'atlas.qualified-bm25-scope-audit.v1' || audit.writesPerformed !== false
      || audit.requestedWorkspace !== seed?.workspace_revision || matches?.length !== 1)
    throw Error('DIAGNOSTIC_SCOPE_UNVERIFIED');
  diagnosticScope = true;
}
if (receipt.schema === 'atlas.eg2-source-byte-qualification.v1') {
  if (receipt.writesPerformed !== false || typeof receipt.evidencePath !== 'string') throw Error('SOURCE_RECEIPT_INVALID');
  const evidence = readFileSync(receipt.evidencePath);
  if (hash(evidence) !== receipt.evidenceSha256) throw Error('SOURCE_EVIDENCE_CHECKSUM_MISMATCH');
  const rows = evidence.toString('utf8').split(/\r?\n/).filter(Boolean).map(JSON.parse);
  const verified = rows.find(row => row.verified === true && row.workspaceRevision === receipt.workspaceRevision
    && (!sourceRef || row.sourceRef === sourceRef));
  seed = verified && { source_ref: verified.sourceRef, source_revision: verified.sourceRevision,
    workspace_revision: verified.workspaceRevision };
}
const digest = /^sha256:[a-f0-9]{64}$/;
if (!seed || !digest.test(seed.workspace_revision) || !digest.test(seed.source_revision) || !seed.source_ref) throw Error('SCOPE_INVALID');
let historicalAuditSha256 = null;
if (historicalAudit) {
  if (!/^\.tmp\/review\/[\w.-]+\.json$/.test(historicalAudit)) throw Error('AUDIT_PATH_INVALID');
  const bytes = readFileSync(historicalAudit);
  const audit = JSON.parse(bytes.toString('utf8'));
  const matches = audit.observations?.filter(row => row.source_ref === seed.source_ref &&
    row.source_revision === seed.source_revision && row.sourceMatches === true && digest.test(row.stored_workspace ?? ''));
  if (audit.schema !== 'atlas.qualified-bm25-scope-audit.v1' || audit.writesPerformed !== false || matches?.length !== 1)
    throw Error('HISTORICAL_SCOPE_UNVERIFIED');
  historicalAuditSha256 = hash(bytes);
  seed = { ...seed, workspace_revision: matches[0].stored_workspace };
}
const target = realpathSync(resolve(REPO_ROOT, seed.source_ref));
const rel = relative(realpathSync(REPO_ROOT), target);
if (rel.startsWith('..') || isAbsolute(rel) || `sha256:${hash(readFileSync(target))}` !== seed.source_revision) throw Error('SOURCE_BYTES_MISMATCH');
const token = loadRepoEnv(process.env).SERVICE_AUTH_TOKEN?.trim();
if (!token) throw Error('SERVICE_AUTH_TOKEN_UNAVAILABLE');
const url = process.env.GO_RETRIEVAL_URL ?? 'http://127.0.0.1:8100';
const body = { query, limit: 20, qualified_only: true, scorer: 'PARADEDB_BM25',
  workspace_revision: seed.workspace_revision, allowed_source_refs: [seed.source_ref],
  source_revision_by_ref: { [seed.source_ref]: seed.source_revision } };
const response = await fetch(`${url}/search/bm25`, { method: 'POST', headers: {
  'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(body), signal: AbortSignal.timeout(25000) });
let data = null;
try { data = await response.json(); } catch {}
const rows = Array.isArray(data?.results) ? data.results : [];
const assessment = assessQualifiedBm25ResponseV1({ httpStatus: response.status, data, scope: seed,
  queryChecksum: `sha256:${hash(query.trim())}` });
const report = { schema: 'atlas.deployed-qualified-bm25-probe.v1', httpStatus: response.status,
  querySha256: hash(query),
  scopeKind: diagnosticScope ? 'REQUESTED_DIAGNOSTIC_ONLY' : historicalAudit ? 'HISTORICAL_DIAGNOSTIC_ONLY' : 'RECEIPT_WORKSPACE', historicalAuditSha256,
  requestedScope: { sourceRef: seed.source_ref, sourceRevision: seed.source_revision, workspaceRevision: seed.workspace_revision },
  responseLane: data?.lane ?? null, scoreType: data?.score_type ?? null, ...assessment,
  writesPerformed: false, canonicalAuthority: false, responseDigest: data ? hash(JSON.stringify(data)) : null };
if (responsePath && assessment.deployedQualifiedProof) {
  writeFileSync(responsePath, JSON.stringify(data, null, 2), { flag: 'wx' });
}
writeFileSync(output, JSON.stringify(report, null, 2), { flag: 'wx' });
console.log(JSON.stringify(report));
