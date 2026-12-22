import { readFileSync, writeFileSync, realpathSync } from 'node:fs';
import { resolve, relative, isAbsolute } from 'node:path';
import { createHash } from 'node:crypto';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';
import { assertSourceBindingScopeV1 } from './lib/source-binding-readonly-fetch-v1.mjs';
import { createSourceBindingResolverV1, snapshotBindingFetcherV1,
  verifySourceBytesAgainstBindingV1 } from './lib/source-binding-resolver-v1.mjs';

const sha = b => createHash('sha256').update(b).digest('hex');
const input = readFileSync('.tmp/review/lineage-query-replay-v10.json');
const manifest = JSON.parse(input.toString('utf8').replace(/^\uFEFF/, '')).corpusManifest;
if (manifest.length !== 64) throw Error('SCOPE_INVALID');
const scopes = [...new Map(manifest.map(m => {
  const s = assertSourceBindingScopeV1({ workspaceRevision: m.workspaceRevision, sourceRef: m.sourceRef });
  return [JSON.stringify(s), s];
})).values()];
const client = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)) });
await client.connect();
let bindings;
try {
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await client.query("SET LOCAL statement_timeout = '15s'");
  bindings = (await client.query(`SELECT repo_id,workspace_revision,canonical_source_ref,source_revision,
    content_digest,binding_checksum,byte_length,producer_revision
    FROM public.atlas_workspace_source_bindings
    WHERE workspace_revision=ANY($1::text[]) AND canonical_source_ref=ANY($2::text[])
    ORDER BY repo_id LIMIT 1025`,
    [[...new Set(scopes.map(s => s.workspaceRevision))], [...new Set(scopes.map(s => s.sourceRef))]])).rows;
  await client.query('ROLLBACK');
} finally { await client.end(); }
if (bindings.length > 1024) throw Error('BINDING_LIMIT');
const resolveBinding = createSourceBindingResolverV1(snapshotBindingFetcherV1(bindings));
const root = realpathSync('.');
const results = manifest.map(m => {
  const b = resolveBinding({ workspaceRevision: m.workspaceRevision, sourceRef: m.sourceRef });
  if (!b) return { canonicalId: m.canonicalId, status: 'BINDING_MISSING_OR_AMBIGUOUS' };
  if (b.sourceRevision !== m.sourceRevision) return { canonicalId: m.canonicalId, status: 'SOURCE_REVISION_MISMATCH' };
  try {
    const path = realpathSync(resolve(root, m.sourceRef));
    const rel = relative(root, path);
    if (rel.startsWith('..') || isAbsolute(rel)) throw Error('SOURCE_SCOPE');
    const bytes = readFileSync(path);
    const proof = verifySourceBytesAgainstBindingV1(b, bytes);
    const span = bytes.subarray(m.byteStart, m.byteEnd);
    const valid = proof.verified && m.byteEnd <= bytes.length && sha(span) === m.contentSha256;
    return { canonicalId: m.canonicalId, status: valid ? 'SOURCE_BYTES_AND_BINDING_MATCH' : 'SOURCE_BYTES_OR_SPAN_MISMATCH',
      sourceRef: b.sourceRef, sourceRevision: b.sourceRevision, workspaceRevision: b.workspaceRevision,
      bindingChecksum: b.bindingChecksum, producerRevision: b.producerRevision };
  } catch { return { canonicalId: m.canonicalId, status: 'SOURCE_READBACK_UNAVAILABLE' }; }
});
const counts = Object.fromEntries([...new Set(results.map(r => r.status))].map(s => [s, results.filter(r => r.status === s).length]));
const report = { schema: 'atlas.wave35.source-binding-audit.v1', inputSha256: sha(input), counts, results,
  readOnly: true, producerTrustVerified: false, canonicalAuthority: false, productionAdmission: false, writesPerformed: false };
writeFileSync('.tmp/review/wave35-source-bindings-v1.json', JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(counts));
