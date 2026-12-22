import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';

const sha = data => createHash('sha256').update(data).digest('hex');
const originalBytes = readFileSync('.tmp/review/wave35-frozen-structural-features-v2.ndjson');
const original = originalBytes.toString('utf8').trim().split(/\r?\n/).map(JSON.parse);
const frozenBytes = readFileSync('.tmp/review/wave35-topology-frozen-v1/manifest.json');
const frozen = JSON.parse(frozenBytes);
if (sha(originalBytes) !== frozen.inputSha256 || original.length !== frozen.requestedRows) throw Error('COHORT_CHANGED');
const accepted = new Set(frozen.rows.map(r => r.candidateId));
const missing = original.filter(r => !accepted.has(r.candidateId));
if (missing.length !== frozen.requestedRows - frozen.acceptedRows || missing.length > 128) throw Error('SCOPE_CHANGED');
const db = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)) });
await db.connect();
let rows;
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await db.query("SET LOCAL statement_timeout = '15s'");
  rows = (await db.query(`SELECT c.id::text,c.chunk_id,c.source_revision,c.workspace_revision,
    e.representation_id,e.model_revision,e.input_sha256,e.input_truncated,
    (e.embedding_fp32 IS NOT NULL) AS has_fp32
    FROM public.codebase_chunk_index c LEFT JOIN public.codebase_chunk_eg2_embeddings e ON e.source_id=c.id
    WHERE c.id=ANY($1::uuid[])`, [missing.map(r => r.candidateId)])).rows;
} finally { try { await db.query('ROLLBACK'); } finally { await db.end(); } }
const byId = new Map();
for (const r of rows) byId.set(r.id, [...(byId.get(r.id) ?? []), r]);
const candidates = missing.map(c => {
  const observations = byId.get(c.candidateId) ?? [];
  const identityMatches = observations.length > 0 && observations.every(r =>
    r.chunk_id === c.canonicalId && r.source_revision === c.sourceRevision && r.workspace_revision === c.workspaceRevision);
  const status = !observations.length ? 'CHUNK_ABSENT' : !identityMatches ? 'IDENTITY_MISMATCH' :
    observations.some(r => r.has_fp32 && !r.input_truncated) ? 'ALTERNATE_VECTOR_REVIEW_REQUIRED' : 'NO_USABLE_EG2_VECTOR';
  return { candidateId: c.candidateId, canonicalId: c.canonicalId, sourceRef: c.sourceRef,
    sourceRevision: c.sourceRevision, workspaceRevision: c.workspaceRevision, contentSha256: c.contentSha256,
    originalOrdinal: c.ordinal, status, observations };
});
const counts = Object.fromEntries([...new Set(candidates.map(c => c.status))].map(s => [s, candidates.filter(c => c.status === s).length]));
const report = { schema: 'atlas.wave35.missing-topology-vectors.v1', status: 'READ_ONLY_PROPOSAL',
  frozenManifestSha256: sha(frozenBytes), counts, candidates, canonicalAuthority: false,
  productionAdmission: false, trainingEligible: false };
writeFileSync('.tmp/review/wave35-missing-topology-vectors-v1.json', JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ missing: missing.length, counts }));
