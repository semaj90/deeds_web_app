import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { resolve, relative, isAbsolute } from 'node:path';
import { createHash } from 'node:crypto';
import { loadRepoEnv, REPO_ROOT } from './connection-config.mjs';
import { assessQualifiedBm25ResponseV1 } from './lib/qualified-bm25-response-v1.mjs';

const [input, output] = process.argv.slice(2);
if (!input || !/^\.tmp\/review\/[\w.-]+\.json$/.test(output ?? '')) throw Error('USAGE_INPUT_OUTPUT');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const receipt = JSON.parse(readFileSync(input, 'utf8'));
let seed = receipt.results?.[0];
if (receipt.schema === 'atlas.eg2-source-byte-qualification.v1') {
  if (receipt.writesPerformed !== false || typeof receipt.evidencePath !== 'string') throw Error('SOURCE_RECEIPT_INVALID');
  const evidence = readFileSync(receipt.evidencePath);
  if (hash(evidence) !== receipt.evidenceSha256) throw Error('SOURCE_EVIDENCE_CHECKSUM_MISMATCH');
  const rows = evidence.toString('utf8').split(/\r?\n/).filter(Boolean).map(JSON.parse);
  const verified = rows.find(row => row.verified === true && row.workspaceRevision === receipt.workspaceRevision);
  seed = verified && { source_ref: verified.sourceRef, source_revision: verified.sourceRevision,
    workspace_revision: verified.workspaceRevision };
}
const digest = /^sha256:[a-f0-9]{64}$/;
if (!seed || !digest.test(seed.workspace_revision) || !digest.test(seed.source_revision) || !seed.source_ref) throw Error('SCOPE_INVALID');
const target = realpathSync(resolve(REPO_ROOT, seed.source_ref));
const rel = relative(realpathSync(REPO_ROOT), target);
if (rel.startsWith('..') || isAbsolute(rel) || `sha256:${hash(readFileSync(target))}` !== seed.source_revision) throw Error('SOURCE_BYTES_MISMATCH');
const token = loadRepoEnv(process.env).SERVICE_AUTH_TOKEN?.trim();
if (!token) throw Error('SERVICE_AUTH_TOKEN_UNAVAILABLE');
const url = process.env.GO_RETRIEVAL_URL ?? 'http://127.0.0.1:8100';
const body = { query: 'PostgreSQL', limit: 20, qualified_only: true, scorer: 'PARADEDB_BM25',
  workspace_revision: seed.workspace_revision, allowed_source_refs: [seed.source_ref],
  source_revision_by_ref: { [seed.source_ref]: seed.source_revision } };
const response = await fetch(`${url}/search/bm25`, { method: 'POST', headers: {
  'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(body), signal: AbortSignal.timeout(25000) });
let data = null;
try { data = await response.json(); } catch {}
const rows = Array.isArray(data?.results) ? data.results : [];
const assessment = assessQualifiedBm25ResponseV1({ httpStatus: response.status, data, scope: seed });
const report = { schema: 'atlas.deployed-qualified-bm25-probe.v1', httpStatus: response.status,
  requestedScope: { sourceRef: seed.source_ref, sourceRevision: seed.source_revision, workspaceRevision: seed.workspace_revision },
  responseLane: data?.lane ?? null, scoreType: data?.score_type ?? null, ...assessment,
  writesPerformed: false, canonicalAuthority: false, responseDigest: data ? hash(JSON.stringify(data)) : null };
writeFileSync(output, JSON.stringify(report, null, 2), { flag: 'wx' });
console.log(JSON.stringify(report));
