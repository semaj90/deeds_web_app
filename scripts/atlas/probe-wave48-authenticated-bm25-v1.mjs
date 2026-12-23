import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { loadRepoEnv } from './connection-config.mjs';
import { assessQualifiedBm25ResponseV1 } from './lib/qualified-bm25-response-v1.mjs';

const sha = b => createHash('sha256').update(b).digest('hex');
const priorBytes = readFileSync('.tmp/review/wave35-live-bm25-requested-v3.json');
const scope = JSON.parse(priorBytes).requestedScope;
if ('sha256:' + sha(readFileSync(scope.sourceRef)) !== scope.sourceRevision) throw Error('SOURCE_DRIFT');
const token = loadRepoEnv().SERVICE_AUTH_TOKEN?.trim();
if (!token) throw Error('SERVICE_AUTH_TOKEN_UNAVAILABLE');
const query = 'backfill feature label';
const body = JSON.stringify({ query, limit: 10, qualified_only: true, scorer: 'PARADEDB_BM25',
  workspace_revision: scope.workspaceRevision, allowed_source_refs: [scope.sourceRef],
  source_revision_by_ref: { [scope.sourceRef]: scope.sourceRevision } });
const endpoint = 'http://127.0.0.1:8100/search/bm25';
const unauth = await fetch(endpoint, { method: 'POST', headers: { 'content-type': 'application/json' }, body,
  signal: AbortSignal.timeout(20000) });
if (![401, 403].includes(unauth.status)) throw Error('UNAUTHENTICATED_NOT_REFUSED');
const response = await fetch(endpoint, { method: 'POST',
  headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token }, body,
  signal: AbortSignal.timeout(30000) });
const raw = Buffer.from(await response.arrayBuffer());
const data = JSON.parse(raw);
const assessment = assessQualifiedBm25ResponseV1({ httpStatus: response.status, data,
  scope: { source_ref: scope.sourceRef, source_revision: scope.sourceRevision,
    workspace_revision: scope.workspaceRevision }, queryChecksum: 'sha256:' + sha(query) });
if (!assessment.deployedQualifiedProof) throw Error('BM25_UNQUALIFIED ' + JSON.stringify(assessment));
const report = { schema: 'atlas.wave48.authenticated-bm25.v1', scopeKind: 'HISTORICAL_DIAGNOSTIC_SCOPE',
  scope, priorSha256: sha(priorBytes), querySha256: sha(query), unauthenticatedStatus: unauth.status,
  httpStatus: response.status, responseSha256: sha(raw), assessment,
  results: data.results.map(({ id, canonical_chunk_id, source_ref, source_revision, workspace_revision,
    packet_key, score, score_type, content_hash }) => ({ id, canonical_chunk_id, source_ref,
    source_revision, workspace_revision, packet_key, score, score_type, content_hash })),
  workspaceAdmission: false, productionAdmission: false, writesPerformed: false };
writeFileSync('.tmp/review/wave48-authenticated-bm25-v1.json', JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({ status: response.status, unauthenticatedStatus: unauth.status, ...assessment }));
