#!/usr/bin/env node
/**
 * E10: Batched PG18 -> Qdrant `atlas_codebase_eg2_mrl_v1` projection (default dry-run).
 * - Fetches PG18 rows in bounded 1,000-row pages.
 * - Takes a Qdrant collection snapshot pre-image before --apply writes.
 * - Upserts in 250-point batches (`eg2_256`, `eg2_768`, `bm25_code`).
 * - Verifies all projected points via paginated Qdrant scroll readback.
 * - Updates `public.atlas_qdrant_collection_mappings` only after 100% readback parity.
 */
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const COLLECTION = 'atlas_codebase_eg2_mrl_v1';
const REPRESENTATION_ID = 'semantic_768_eg2_trt_rtx_v1';
const EMBEDDING_SCHEMA = 'eg2-mrl-v1';
const SPARSE_TOKENIZER_REV = 'unicode-word-lower-fnv1a32-tf-v1';
const WORKSPACE_REV = 'sha256:4c0a2ce6d7eb4b234618e0a05f1a8c80d5ce6071406e5c068b65ed5aa12ebce0';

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

function runPsql(sql) {
  return execFileSync(
    'docker',
    ['exec', '-i', 'legal-ai-postgres', 'psql', '-U', 'legal_admin', '-d', 'legal_ai_db', '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1'],
    { input: sql, encoding: 'utf8', timeout: 60_000, maxBuffer: 128 * 1024 * 1024 },
  ).trim();
}

const apply = process.argv.includes('--apply');
const limitArg = process.argv.find((a) => a.startsWith('--limit='));
const manifestArg = process.argv.find((a) => a.startsWith('--manifest='))?.slice('--manifest='.length);
const maxRows = limitArg ? Math.max(1, Number(limitArg.slice(8))) : 1_000_000;
const pgPageSize = 1000;
const qdrantBatchSize = 250;
const qdrantUrl = (process.env.QDRANT_URL ?? 'http://127.0.0.1:6333').replace(/\/+$/, '');

const rows = [];
if (manifestArg) {
  const manifestIds = [...new Set(
    readFileSync(path.resolve(manifestArg), 'utf8')
      .split(/\r?\n/)
      .filter((l) => l.trim())
      .map((l) => JSON.parse(l).id)
      .filter((id) => typeof id === 'string' && /^[0-9a-f-]{36}$/i.test(id)),
  )];
  for (let i = 0; i < manifestIds.length; i += pgPageSize) {
    const slice = manifestIds.slice(i, i + pgPageSize);
    const idList = slice.map((id) => `'${id}'::uuid`).join(',');
    const sql = [
      'BEGIN READ ONLY;',
      "SET LOCAL statement_timeout='45s';",
      "SELECT coalesce(json_agg(t), '[]') FROM (",
      '  SELECT e.source_id::text AS chunk_id, e.relative_path, coalesce(e.domain, \'\') AS domain,',
      '    coalesce(e.content_hash, \'\') AS content_hash, e.representation_id, e.model_revision,',
      '    e.embedding::text AS embedding_text, coalesce(e.input_sha256, \'\') AS input_sha256,',
      '    e.input_truncated, coalesce(c.content, \'\') AS content',
      '  FROM public.codebase_chunk_eg2_embeddings e',
      '  JOIN public.codebase_chunk_index c ON c.id = e.source_id',
      `  WHERE e.representation_id = '${REPRESENTATION_ID}'`,
      `    AND e.source_id IN (${idList})`,
      '  ORDER BY e.created_at ASC, e.source_id ASC',
      ') t;',
      'ROLLBACK;',
    ].join('\n');
    const page = JSON.parse(runPsql(sql) || '[]');
    if (Array.isArray(page) && page.length > 0) rows.push(...page);
  }
} else {
  for (let offset = 0; offset < maxRows; offset += pgPageSize) {
    const pageLimit = Math.min(pgPageSize, maxRows - offset);
    const sql = [
      'BEGIN READ ONLY;',
      "SET LOCAL statement_timeout='45s';",
      "SELECT coalesce(json_agg(t), '[]') FROM (",
      '  SELECT e.source_id::text AS chunk_id, e.relative_path, coalesce(e.domain, \'\') AS domain,',
      '    coalesce(e.content_hash, \'\') AS content_hash, e.representation_id, e.model_revision,',
      '    e.embedding::text AS embedding_text, coalesce(e.input_sha256, \'\') AS input_sha256,',
      '    e.input_truncated, coalesce(c.content, \'\') AS content',
      '  FROM public.codebase_chunk_eg2_embeddings e',
      '  JOIN public.codebase_chunk_index c ON c.id = e.source_id',
      `  WHERE e.representation_id = '${REPRESENTATION_ID}'`,
      '  ORDER BY e.created_at ASC, e.source_id ASC',
      `  LIMIT ${pageLimit} OFFSET ${offset}`,
      ') t;',
      'ROLLBACK;',
    ].join('\n');
    const page = JSON.parse(runPsql(sql) || '[]');
    if (!Array.isArray(page) || page.length === 0) break;
    rows.push(...page);
    if (page.length < pageLimit) break;
  }
}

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
      representation_revision: 'pending',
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
  pt.payload.representation_revision = sealedProjectionRevision;
}

let snapshotName = null;
let upserted = 0;
let readbackPointsCount = null;
let readbackVerifiedCount = 0;
let pgBindingUpdated = false;

const skipSnapshot = process.argv.includes('--skip-snapshot');
if (apply && points.length > 0) {
  if (!skipSnapshot) {
    const snapRes = await fetch(`${qdrantUrl}/collections/${COLLECTION}/snapshots`, {
      method: 'POST',
      signal: AbortSignal.timeout(30_000),
    });
    if (!snapRes.ok) {
      throw new Error(`QDRANT_SNAPSHOT_FAILED:${snapRes.status}:${await snapRes.text()}`);
    }
    const snapJson = await snapRes.json();
    snapshotName = snapJson?.result?.name ?? null;
  }

  for (let i = 0; i < points.length; i += qdrantBatchSize) {
    const batch = points.slice(i, i + qdrantBatchSize);
    const res = await fetch(`${qdrantUrl}/collections/${COLLECTION}/points?wait=true`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ points: batch }),
      signal: AbortSignal.timeout(60_000),
    });
    if (!res.ok) {
      throw new Error(`QDRANT_UPSERT_FAILED:offset=${i}:${res.status}:${await res.text()}`);
    }
    upserted += batch.length;
  }

  const infoRes = await fetch(`${qdrantUrl}/collections/${COLLECTION}`, { signal: AbortSignal.timeout(10_000) });
  if (infoRes.ok) {
    const info = await infoRes.json();
    readbackPointsCount = Number(info?.result?.points_count ?? 0);
  }

  const expectedIds = new Set(points.map((p) => p.id));
  if (manifestArg) {
    const idArr = [...expectedIds];
    for (let i = 0; i < idArr.length; i += 500) {
      const slice = idArr.slice(i, i + 500);
      const getRes = await fetch(`${qdrantUrl}/collections/${COLLECTION}/points`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ids: slice, with_payload: true, with_vector: false }),
        signal: AbortSignal.timeout(30_000),
      });
      if (!getRes.ok) {
        throw new Error(`QDRANT_POINTS_READBACK_FAILED:${getRes.status}`);
      }
      const getData = await getRes.json();
      for (const pt of getData?.result ?? []) {
        if (
          expectedIds.has(pt.id) &&
          pt.payload?.workspace_revision === WORKSPACE_REV &&
          pt.payload?.representation_id === REPRESENTATION_ID &&
          pt.payload?.representation_revision === sealedProjectionRevision
        ) {
          readbackVerifiedCount++;
        }
      }
    }
  } else {
    let nextOffset = null;
    while (true) {
      const body = {
        limit: 500,
        with_payload: true,
        with_vector: false,
        ...(nextOffset !== null ? { offset: nextOffset } : {}),
      };
      const scrollRes = await fetch(`${qdrantUrl}/collections/${COLLECTION}/points/scroll`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(30_000),
      });
      if (!scrollRes.ok) {
        throw new Error(`QDRANT_SCROLL_FAILED:${scrollRes.status}`);
      }
      const scrollData = await scrollRes.json();
      const pts = scrollData?.result?.points ?? [];
      for (const pt of pts) {
        if (
          expectedIds.has(pt.id) &&
          pt.payload?.workspace_revision === WORKSPACE_REV &&
          pt.payload?.representation_id === REPRESENTATION_ID &&
          pt.payload?.representation_revision === sealedProjectionRevision
        ) {
          readbackVerifiedCount++;
        }
      }
      nextOffset = scrollData?.result?.next_page_offset ?? null;
      if (nextOffset === null || pts.length === 0) break;
    }
  }

  if (readbackVerifiedCount === points.length) {
    const updateSql = [
      'BEGIN;',
      "SET LOCAL statement_timeout='15s';",
      `UPDATE public.atlas_qdrant_collection_mappings`,
      `SET details_jsonb = jsonb_set(coalesce(details_jsonb, '{}'::jsonb), '{eg2_mrl_binding_v1,projectionRevision}', to_jsonb('${sealedProjectionRevision}'::text), true)`,
      `WHERE collection_name = '${COLLECTION}'`,
      `  AND representation_id = '${REPRESENTATION_ID}';`,
      'COMMIT;',
    ].join('\n');
    runPsql(updateSql);
    pgBindingUpdated = true;
  }
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const outPath = path.join(root, '.tmp', 'atlas', 'eg2-mrl-batch-projection-receipt-v1.json');
mkdirSync(path.dirname(outPath), { recursive: true });
const receipt = {
  schema: 'atlas.eg2-mrl-batch-projection.v1',
  mode: apply ? 'APPLY_BATCH_PROJECTION' : 'DRY_RUN',
  collection: COLLECTION,
  representationId: REPRESENTATION_ID,
  workspaceRevision: WORKSPACE_REV,
  projectionRevision: sealedProjectionRevision,
  snapshotPreImage: snapshotName,
  pg18RowsRead: rows.length,
  pointsPrepared: points.length,
  pointsUpserted: upserted,
  qdrantReadbackPointsCount: readbackPointsCount,
  qdrantReadbackVerifiedCount: readbackVerifiedCount,
  pgBindingUpdated,
  writesPerformed: apply && upserted > 0,
  canonicalAuthority: false,
};
writeFileSync(outPath, JSON.stringify(receipt, null, 2), 'utf8');
console.log(JSON.stringify({ ...receipt, reportPath: outPath }, null, 2));
