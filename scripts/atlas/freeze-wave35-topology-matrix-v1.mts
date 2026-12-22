import { createHash } from 'node:crypto';
import { readFileSync, realpathSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve, relative, isAbsolute } from 'node:path';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl, REPO_ROOT } from './connection-config.mjs';
import { encodeRetrievalDocument } from '../../sveltekit-frontend/src/lib/server/atlas/embedding/embeddinggemma-task-representation-v1.js';
import { qualifyNormalizedLineEndingSpanV1, verifyNormalizedLineEndingSpanReadbackV1 } from './lib/chunk-source-span-v1.mjs';

const sha = (b: string | Buffer) => createHash('sha256').update(b).digest('hex');
const input = readFileSync('.tmp/review/wave35-frozen-structural-features-v2.ndjson');
const cohort = input.toString('utf8').trim().split(/\r?\n/).map(line => JSON.parse(line));
if (cohort.length !== 2048 || new Set(cohort.map(c => c.candidateId)).size !== 2048 ||
    cohort.some((c, i) => c.ordinal !== i)) throw Error('COHORT_IDENTITY');
const root = realpathSync(REPO_ROOT);
const db = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)) });
const byId = new Map<string, any[]>();
let upstreamRevision: string;
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await db.query("SET LOCAL statement_timeout = '30s'");
  const registry = (await db.query(`SELECT upstream_revision FROM public.atlas_representations
    WHERE representation_id='semantic_768_eg2_trt_rtx_v1'`)).rows;
  if (registry.length !== 1 || !registry[0].upstream_revision) throw Error('REPRESENTATION_REGISTRY');
  upstreamRevision = registry[0].upstream_revision;
  for (let start = 0; start < cohort.length; start += 128) {
    const ids = cohort.slice(start, start + 128).map(c => c.candidateId);
    const { rows } = await db.query(`SELECT c.id,c.chunk_id,c.source_ref,c.source_revision,c.workspace_revision,
      c.content,e.input_sha256,e.model_revision,e.representation_id,e.embedding_fp32::text AS vector
      FROM public.codebase_chunk_index c JOIN public.codebase_chunk_eg2_embeddings e ON e.source_id=c.id
      WHERE c.id=ANY($1::uuid[]) AND e.representation_id='semantic_768_eg2_trt_rtx_v1'
        AND e.input_truncated IS FALSE AND e.embedding_fp32 IS NOT NULL`, [ids]);
    for (const r of rows) byId.set(r.id, [...(byId.get(r.id) ?? []), r]);
  }
} finally { try { await db.query('ROLLBACK'); } finally { await db.end(); } }
const rejected: Record<string, number> = {};
const reject = (reason: string) => { rejected[reason] = (rejected[reason] ?? 0) + 1; };
const accepted: any[] = [], vectors: Buffer[] = [];
for (const c of cohort) {
  const matches = byId.get(c.candidateId) ?? [];
  if (matches.length !== 1) { reject(matches.length ? 'AMBIGUOUS_VECTOR' : 'NO_VECTOR'); continue; }
  const r = matches[0];
  if (r.model_revision !== upstreamRevision) { reject('MODEL_REVISION_MISMATCH'); continue; }
  if (r.chunk_id !== c.canonicalId || r.source_ref !== c.sourceRef || r.source_revision !== c.sourceRevision ||
      r.workspace_revision !== c.workspaceRevision || sha(r.content) !== c.contentSha256 ||
      encodeRetrievalDocument(r.content, r.source_ref).formattedTextChecksum !== r.input_sha256) {
    reject('DOCUMENT_BINDING'); continue;
  }
  try {
    const path = realpathSync(resolve(root, c.sourceRef)), rel = relative(root, path);
    if (rel.startsWith('..') || isAbsolute(rel)) { reject('SOURCE_SCOPE'); continue; }
    const bytes = readFileSync(path);
    const span = qualifyNormalizedLineEndingSpanV1({ sourceBytes: bytes, chunkContent: r.content, sourceRef: r.source_ref });
    if ('sha256:' + sha(bytes) !== c.sourceRevision || span.status !== 'BYTE_MATCH_NOT_ADMITTED' ||
        !verifyNormalizedLineEndingSpanReadbackV1({ descriptor: span, sourceBytes: bytes, chunkBytes: Buffer.from(r.content),
          expectedSourceRef: c.sourceRef, expectedSourceRevision: c.sourceRevision }).verified) {
      reject('SOURCE_BYTES'); continue;
    }
    const v = JSON.parse(r.vector);
    if (!Array.isArray(v) || v.length !== 768 || !v.every(Number.isFinite) || !v.some(x => x !== 0)) {
      reject('VECTOR_INVALID'); continue;
    }
    const packed = Buffer.alloc(768 * 4);
    v.forEach((x: number, i: number) => packed.writeFloatLE(x, i * 4));
    if (Array.from({ length: 768 }, (_, i) => packed.readFloatLE(i * 4)).some(x => !Number.isFinite(x))) {
      reject('VECTOR_F32_INVALID'); continue;
    }
    vectors.push(packed);
    accepted.push({ ordinal: accepted.length, originalOrdinal: c.ordinal, candidateId: c.candidateId,
      canonicalId: c.canonicalId, sourceRef: c.sourceRef, sourceRevision: c.sourceRevision,
      workspaceRevision: c.workspaceRevision, contentSha256: c.contentSha256,
      inputSha256: r.input_sha256, modelRevision: r.model_revision, representationId: r.representation_id,
      split: c.split, vectorSha256: sha(packed) });
  } catch { reject('SOURCE_OR_VECTOR_READ_FAILURE'); }
}
const models = [...new Set(accepted.map(c => c.modelRevision))];
const matrix = Buffer.concat(vectors);
const out = '.tmp/review/wave35-topology-frozen-v1';
mkdirSync(out, { recursive: true });
const manifest = { schema: 'atlas.wave35-topology-frozen.v1', status: 'DIAGNOSTIC_PROPOSAL_ONLY',
  inputSha256: sha(input), requestedRows: cohort.length, acceptedRows: accepted.length, rejected,
  modelRevisions: models, comparable: models.length === 1 && !!models[0] && accepted.length >= 2,
  dtype: 'FLOAT32_LE', dimensions: 768, matrixSha256: sha(matrix),
  orderedIdentitySha256: sha(JSON.stringify(accepted.map(c => [c.candidateId, c.sourceRevision, c.vectorSha256]))),
  canonicalAuthority: false, productionAdmission: false, trainingEligible: false, rows: accepted };
writeFileSync(out + '/matrix.f32le', matrix);
writeFileSync(out + '/manifest.json', JSON.stringify(manifest, null, 2) + '\n');
console.log(JSON.stringify({ requested: cohort.length, accepted: accepted.length, rejected, models, matrixSha256: sha(matrix), comparable: manifest.comparable }));
