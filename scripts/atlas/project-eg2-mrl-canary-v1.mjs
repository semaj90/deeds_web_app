#!/usr/bin/env node
/**
 * E10: Bounded PG18 -> Qdrant `atlas_codebase_eg2_mrl_v1` projection (default dry-run).
 * Uses the exact Go `eg2_mrl_query.go` contract (`DeterministicEG2PointUUID`, `MRLPrefix` 256/768,
 * `EncodeBM25CodeSparseVector` FNV-1a 32-bit TF, `eg2-mrl-v1` payload).
 */
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const COLLECTION = 'atlas_codebase_eg2_mrl_v1';
const REPRESENTATION_ID = 'semantic_768_eg2_trt_rtx_v1';
const EMBEDDING_SCHEMA = 'eg2-mrl-v1';
const SPARSE_TOKENIZER_REV = 'unicode-word-lower-fnv1a32-tf-v1';
const WORKSPACE_REV = 'sha256:4c0a2ce6d7eb4b234618e0a05f1a8c80d5ce6071406e5c068b65ed5aa12ebce0';
// The historical digest has no verified representation-registry binding.
const REPR_REV = null;

function deterministicPointUuid(chunkId, representationId, embeddingRevision, embeddingSchema) {
  const buf = createHash('sha256')
    .update([chunkId, representationId, embeddingRevision, embeddingSchema].join('\x00'), 'utf8')
    .digest();
  buf[6] = (buf[6] & 0x0f) | 0x50;
  buf[8] = (buf[8] & 0x3f) | 0x80;
  const h = buf.toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

function l2Slice(vec, dim) {
  const out = vec.slice(0, dim);
  let sumSq = 0;
  for (let i = 0; i < out.length; i++) sumSq += out[i] * out[i];
  const norm = Math.sqrt(sumSq);
  if (norm <= 0 || !Number.isFinite(norm)) return null;
  for (let i = 0; i < out.length; i++) out[i] = out[i] / norm;
  return out;
}

function fnv1a32(str) {
  let hash = 0x811c9dc5;
  const bytes = Buffer.from(str, 'utf8');
  for (let i = 0; i < bytes.length; i++) {
    hash ^= bytes[i];
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

function encodeBm25CodeSparse(text) {
  const tf = new Map();
  const matches = String(text ?? '').match(/[\p{L}\p{Nd}_]+/gu) ?? [];
  for (const tok of matches) {
    const idx = fnv1a32(tok.toLowerCase());
    tf.set(idx, (tf.get(idx) ?? 0) + 1);
  }
  if (tf.size === 0) return null;
  const indices = [...tf.keys()].sort((a, b) => a - b);
  const values = indices.map((idx) => tf.get(idx));
  return { indices, values };
}

const apply = process.argv.includes('--apply');
const limitArg = process.argv.find((a) => a.startsWith('--limit='));
const limit = limitArg ? Math.max(1, Math.min(500, Number(limitArg.slice(8)))) : 100;
const qdrantUrl = (process.env.QDRANT_URL ?? 'http://127.0.0.1:6333').replace(/\/+$/, '');

const sql = [
  'BEGIN READ ONLY;',
  "SET LOCAL statement_timeout='30s';",
  "SELECT coalesce(json_agg(t), '[]') FROM (",
  '  SELECT e.source_id::text AS chunk_id, e.relative_path, coalesce(e.domain, \'\') AS domain,',
  '    coalesce(e.content_hash, \'\') AS content_hash, e.representation_id, e.model_revision,',
  '    e.embedding_fp32::text AS embedding_text, coalesce(e.input_sha256, \'\') AS input_sha256,',
  '    e.input_truncated, coalesce(c.content, \'\') AS content',
  '  FROM public.codebase_chunk_eg2_embeddings e',
  '  JOIN public.codebase_chunk_index c ON c.id = e.source_id',
  `  WHERE e.representation_id = '${REPRESENTATION_ID}' AND e.embedding_fp32 IS NOT NULL`,
  '  ORDER BY e.created_at ASC, e.source_id ASC',
  `  LIMIT ${limit}`,
  ') t;',
  'ROLLBACK;',
].join('\n');

const raw = execFileSync(
  'docker',
  ['exec', '-i', 'legal-ai-postgres', 'psql', '-U', 'legal_admin', '-d', 'legal_ai_db', '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1'],
  { input: sql, encoding: 'utf8', timeout: 35_000, maxBuffer: 64 * 1024 * 1024 },
).trim();

const rows = JSON.parse(raw || '[]');
const points = [];
const manifestEntries = [];
for (const row of rows) {
  const vec = JSON.parse(row.embedding_text);
  const v256 = l2Slice(vec, 256);
  const v768 = l2Slice(vec, 768);
  if (!v256 || !v768) continue;
  const sparse = encodeBm25CodeSparse(`${row.relative_path}\n${row.content}`);
  const id = deterministicPointUuid(row.chunk_id, row.representation_id, row.model_revision, EMBEDDING_SCHEMA);
  manifestEntries.push({
    pointId: id,
    chunkId: row.chunk_id,
    sourceRef: row.relative_path,
    inputSha256: row.input_sha256 || null,
    embeddingRevision: row.model_revision,
  });
  const vector = { eg2_256: v256, eg2_768: v768 };
  if (sparse) vector.bm25_code = sparse;
  points.push({
    id,
    vector,
    payload: {
      chunk_id: row.chunk_id,
      source_ref: row.relative_path,
      source_path: row.relative_path,
      domain_id: row.domain || null,
      chunk_hash: row.content_hash || null,
      workspace_revision: WORKSPACE_REV,
      representation_id: row.representation_id,
      representation_revision: REPR_REV,
      embedding_model: 'google/embeddinggemma-2',
      embedding_revision: row.model_revision,
      embedding_schema: EMBEDDING_SCHEMA,
      sparse_tokenizer_revision: SPARSE_TOKENIZER_REV,
      input_sha256: row.input_sha256 || null,
      input_truncated: Boolean(row.input_truncated),
      is_current: true,
    },
  });
}

manifestEntries.sort((a, b) => a.pointId.localeCompare(b.pointId));
const sealedProjectionRevision = `sha256:${createHash('sha256')
  .update(JSON.stringify({ collection: COLLECTION, workspaceRevision: WORKSPACE_REV, representationId: REPRESENTATION_ID, entries: manifestEntries }))
  .digest('hex')}`;
for (const pt of points) {
  pt.payload.projection_revision = sealedProjectionRevision;
}

let upserted = 0;
let readbackPointsCount = null;
let readbackVerifiedCount = 0;
if (apply && points.length > 0) {
  if (!REPR_REV) throw new Error('EG2_REGISTERED_REPRESENTATION_REVISION_REQUIRED');
  const res = await fetch(`${qdrantUrl}/collections/${COLLECTION}/points?wait=true`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ points }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) {
    throw new Error(`QDRANT_UPSERT_FAILED:${res.status}:${await res.text()}`);
  }
  upserted = points.length;
  const infoRes = await fetch(`${qdrantUrl}/collections/${COLLECTION}`, { signal: AbortSignal.timeout(10_000) });
  if (infoRes.ok) {
    const info = await infoRes.json();
    readbackPointsCount = Number(info?.result?.points_count ?? 0);
  }
  const scrollRes = await fetch(`${qdrantUrl}/collections/${COLLECTION}/points/scroll`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ limit: Math.max(100, points.length), with_payload: true, with_vector: false }),
    signal: AbortSignal.timeout(15_000),
  });
  if (scrollRes.ok) {
    const scrollData = await scrollRes.json();
    const expectedIds = new Set(points.map((p) => p.id));
    for (const pt of scrollData?.result?.points ?? []) {
      if (
        expectedIds.has(pt.id) &&
        pt.payload?.workspace_revision === WORKSPACE_REV &&
        pt.payload?.representation_id === REPRESENTATION_ID &&
        pt.payload?.representation_revision === REPR_REV &&
        pt.payload?.projection_revision === sealedProjectionRevision
      ) {
        readbackVerifiedCount++;
      }
    }
  }
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const outPath = path.join(root, '.tmp', 'atlas', 'eg2-mrl-canary-projection-receipt-v1.json');
mkdirSync(path.dirname(outPath), { recursive: true });
const receipt = {
  schema: 'atlas.eg2-mrl-canary-projection.v1',
  mode: apply ? 'APPLY_BOUNDED_CANARY' : 'DRY_RUN',
  collection: COLLECTION,
  representationId: REPRESENTATION_ID,
  workspaceRevision: WORKSPACE_REV,
  projectionRevision: sealedProjectionRevision,
  pg18RowsRead: rows.length,
  pointsPrepared: points.length,
  pointsUpserted: upserted,
  qdrantReadbackPointsCount: readbackPointsCount,
  qdrantReadbackVerifiedCount: readbackVerifiedCount,
  writesPerformed: apply && upserted > 0,
  canonicalAuthority: false,
};
writeFileSync(outPath, JSON.stringify(receipt, null, 2), 'utf8');
console.log(JSON.stringify({ ...receipt, reportPath: outPath }, null, 2));
