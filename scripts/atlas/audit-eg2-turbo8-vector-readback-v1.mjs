import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';
import { validateEg2Fp32ProjectionInputV1 } from './lib/eg2-qdrant-projection-payload-v1.mjs';
import { proposeEg2Turbo8CanaryMetadataV1, eg2Turbo8Mrl512RecipeRevisionV1 } from './lib/eg2-turbo8-projection-input-contract-v1.mjs';

// Read-only diagnostic. A matching vector does not authorize a projection binding.
const { Client } = createRequire(new URL('../../sveltekit-frontend/package.json', import.meta.url))('pg');
const output = process.argv[2];
if (!/^\.tmp\/review\/[a-zA-Z0-9._-]+\.json$/.test(output ?? '')) throw new Error('SCRATCH_OUTPUT_REQUIRED');
const collections = ['codebase_chunks_eg2_768_turbo8', 'codebase_chunks_eg2_mrl512_turbo8'];
// Optional dry-run manifest limits the comparison to an explicitly selected cohort.
const samplePath = process.argv[3];
const manifest = samplePath ? JSON.parse(readFileSync(samplePath, 'utf8')) : null;
const selected = manifest?.candidateManifestSample ?? null;
const selectedWorkspaceId = manifest?.sourceAdmissionOwner?.workspaceId ?? null;
if (samplePath && (!Array.isArray(selected) || !selected.length || selected.length > 32
  || selected.some(x => !/^[0-9a-f-]{36}$/i.test(x.chunkId ?? '')))) throw new Error('INVALID_CANARY_MANIFEST');
const selectedById = new Map((selected ?? []).map(x => [x.chunkId, x]));
if (selected && selectedById.size !== selected.length) throw new Error('DUPLICATE_CANARY_ID');
const db = new Client({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)) });
const hash = createHash('sha256');
function cosine(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length || !a.length
    || [...a, ...b].some(x => !Number.isFinite(x))) return null;
  const dot = a.reduce((s, x, i) => s + x * b[i], 0);
  const norm = Math.sqrt(a.reduce((s, x) => s + x*x, 0) * b.reduce((s, x) => s + x*x, 0));
  return norm > 0 ? dot / norm : null;
}
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const identity = (await db.query("SELECT current_database() AS database, current_setting('transaction_read_only') AS read_only")).rows[0];
  const results = [];
  for (const collection of collections) {
    const res = await fetch(`http://127.0.0.1:6333/collections/${collection}/points/scroll`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ limit: 64, with_payload: true, with_vector: true,
        ...(selected ? { filter: { must: [{ key: 'pg_id', match: { any: [...selectedById.keys()] } }] } } : {}) }), signal: AbortSignal.timeout(30000),
    });
    if (!res.ok) throw new Error('QDRANT_READ_FAILED');
    const points = (await res.json()).result.points;
    const ids = points.map(p => p.payload?.pg_id).filter(id => typeof id === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id));
    const rows = (await db.query(`SELECT e.source_id::text AS id, e.representation_id, e.model_revision,
      e.input_sha256, e.input_truncated, e.embedding_fp32::text AS embedding_text,
      c.source_ref, c.source_revision, c.content_hash
      FROM public.codebase_chunk_eg2_embeddings e JOIN public.codebase_chunk_index c ON c.id=e.source_id
      WHERE e.source_id=ANY($1::uuid[]) AND e.representation_id='semantic_768_eg2_trt_rtx_v1'`, [ids])).rows;
    const byId = new Map();
    for (const row of rows) byId.set(row.id, [...(byId.get(row.id) ?? []), row]);
    const rejected = {}, scores = [], proposalStates = {}, proposals = [], identityMismatchFields = {};
    let workspaceMismatches = 0, missingProjectionFields = 0;
    for (const p of points) {
      const payload = p.payload ?? {}, matches = byId.get(payload.pg_id) ?? [];
      if (selected && payload.workspace_revision !== selectedById.get(payload.pg_id)?.workspaceRevision) workspaceMismatches++;
      if (!payload.projection_revision || !payload.projection_input_owner || !payload.projection_input_precision) missingProjectionFields++;
      let reason = null, score = null;
      if (matches.length !== 1) reason = 'CANONICAL_ROW_MISSING_OR_AMBIGUOUS';
      else {
        const row = matches[0];
        for (const [field, expected] of Object.entries({
          source_ref: row.source_ref, source_revision: row.source_revision,
          content_hash: row.content_hash, model_revision: row.model_revision, input_sha256: row.input_sha256,
        })) {
          if (payload[field] !== expected) identityMismatchFields[field] = (identityMismatchFields[field] ?? 0) + 1;
        }
        if (payload.source_ref !== row.source_ref || payload.source_revision !== row.source_revision
          || payload.content_hash !== row.content_hash || payload.model_revision !== row.model_revision
          || payload.input_sha256 !== row.input_sha256) reason = 'SOURCE_OR_MODEL_IDENTITY_MISMATCH';
        else try {
          // This validates the numerical input shape only. The payload's workspace
          // revision remains unqualified until matched to the selected admission.
          const vector = validateEg2Fp32ProjectionInputV1({ ...row, workspace_revision: payload.workspace_revision });
          const target = p.vector?.content;
          score = cosine(vector.slice(0, collection.includes('mrl512') ? 512 : 768), target);
          if (score === null) reason = 'VECTOR_INVALID';
        } catch (error) { reason = String(error.message); }
      }
      if (reason) rejected[reason] = (rejected[reason] ?? 0) + 1;
      else scores.push(score);
      if (selected) {
        const assessment = proposeEg2Turbo8CanaryMetadataV1({ point: p, candidate: selectedById.get(payload.pg_id),
          canonical: matches.length === 1 ? matches[0] : null, dimensions: collection.includes('mrl512') ? 512 : 768,
          cosine: score, workspaceId: selectedWorkspaceId });
        proposalStates[assessment.state] = (proposalStates[assessment.state] ?? 0) + 1;
        if (assessment.proposal) {
          proposals.push(assessment.proposal);
          hash.update(JSON.stringify(assessment.proposal) + '\n');
        }
      }
      hash.update(JSON.stringify([collection, p.id, payload.pg_id ?? null, reason, score]) + '\n');
    }
    results.push({ collection, sampled: points.length, expected: selected?.length ?? null,
      missingSelected: selected ? selected.filter(x => !points.some(p => p.payload?.pg_id === x.chunkId)).length : null,
      workspaceMismatches, missingProjectionFields, identityMismatchFields, compared: scores.length, rejected, proposalStates, proposals,
      cosine: { min: scores.length ? Math.min(...scores) : null, mean: scores.length ? scores.reduce((a,b)=>a+b,0)/scores.length : null } });
  }
  await db.query('ROLLBACK');
  const report = { schema: 'atlas.eg2-turbo8-vector-readback.v1', identity, results,
    recipeRevision: eg2Turbo8Mrl512RecipeRevisionV1(), readbackSha256: hash.digest('hex'),
    writesPerformed: false, projectionBindingQualified: false, limitations: ['Bounded sample; no representative recall proof.', 'Qdrant and PostgreSQL reads are not atomic.', 'Numerical parity does not establish workspace admission.'] };
  writeFileSync(output, JSON.stringify(report, null, 2), { flag: 'wx' });
  console.log(JSON.stringify(report));
} finally { await db.query('ROLLBACK').catch(() => {}); await db.end(); }
