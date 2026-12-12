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
import {
  buildEg2QdrantProjectionPayloadV1,
  matchesEg2QdrantProjectionPayloadReadbackV1,
} from './lib/eg2-qdrant-projection-payload-v1.mjs';

const COLLECTION = 'atlas_codebase_eg2_mrl_v1';
const REPRESENTATION_ID = 'semantic_768_eg2_trt_rtx_v1';
const EMBEDDING_SCHEMA = 'eg2-mrl-v1';
const SPARSE_TOKENIZER_REV = 'unicode-word-lower-fnv1a32-tf-v1';
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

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
const receiptArg = process.argv.find((a) => a.startsWith('--receipt='))?.slice('--receipt='.length);
const maxRows = limitArg ? Math.max(1, Number(limitArg.slice(8))) : 1_000_000;
const pgPageSize = 1000;
const qdrantBatchSize = 250;
const qdrantUrl = (process.env.QDRANT_URL ?? 'http://127.0.0.1:6333').replace(/\/+$/, '');

function buildProjectionPageSql({ ids, limit, offset }) {
  const filters = ids
    ? `    AND e.source_id IN (${ids.map((id) => `'${id}'::uuid`).join(',')})`
    : '';
  const paging = ids ? '' : `  LIMIT ${limit} OFFSET ${offset}`;
  return [
    'BEGIN READ ONLY;',
    "SET LOCAL statement_timeout='45s';",
    "SELECT coalesce(json_agg(t), '[]') FROM (",
    '  SELECT e.source_id::text AS chunk_id, e.relative_path, coalesce(e.domain, \'\') AS domain,',
    "    CASE WHEN lineage.proven_lineage_count = 1 AND lineage.bound_lineage_count = 1 THEN lineage.qualified_source_ref ELSE coalesce(c.source_ref, '') END AS source_ref,",
    '    c.source_revision, c.workspace_revision,',
    '    coalesce(c.content_hash, \'\') AS content_hash, coalesce(e.content_hash, \'\') AS embedding_content_hash,',
    '    c.content_hash_scope, c.content_hash_algorithm, e.representation_id, e.model_revision,',
    '    e.embedding_fp32::text AS embedding_text, coalesce(e.input_sha256, \'\') AS input_sha256,',
    '    e.input_truncated, coalesce(c.content, \'\') AS content,',
    '    lineage.packet_key, lineage.candidate_id, lineage.qualified_source_ref, lineage.proven_lineage_count, lineage.bound_lineage_count,',
    '    CASE',
    "      WHEN lineage.proven_lineage_count = 1 AND lineage.bound_lineage_count = 1 THEN 'EXACT_UNIQUE_BOUND'",
    "      WHEN lineage.proven_lineage_count > 1 OR lineage.bound_lineage_count > 1 THEN 'AMBIGUOUS'",
    "      WHEN lineage.proven_lineage_count = 1 THEN 'PROVEN_LINEAGE_UNBOUND'",
    "      ELSE 'NO_PROVEN_LINEAGE'",
    '    END AS lineage_binding_status',
    '  FROM public.codebase_chunk_eg2_embeddings e',
    '  JOIN public.codebase_chunk_index c ON c.id = e.source_id',
    '  LEFT JOIN LATERAL (',
    '    SELECT',
    "      count(DISTINCT l.id) FILTER (WHERE l.revision_status = 'PROVEN' AND l.membership_status IN ('EXACT_SINGLE_MEMBER', 'EXACT_MULTI_MEMBER') AND l.canonical_chunk_id = c.chunk_id AND l.source_revision = c.source_revision)::int AS proven_lineage_count,",
    "      count(DISTINCT l.id) FILTER (WHERE l.revision_status = 'PROVEN' AND l.membership_status IN ('EXACT_SINGLE_MEMBER', 'EXACT_MULTI_MEMBER') AND l.canonical_chunk_id = c.chunk_id AND l.source_revision = c.source_revision AND b.canonical_source_ref IS NOT NULL)::int AS bound_lineage_count,",
    "      (array_agg(l.packet_key ORDER BY l.packet_key) FILTER (WHERE l.revision_status = 'PROVEN' AND l.membership_status IN ('EXACT_SINGLE_MEMBER', 'EXACT_MULTI_MEMBER') AND l.canonical_chunk_id = c.chunk_id AND l.source_revision = c.source_revision AND b.canonical_source_ref IS NOT NULL))[1] AS packet_key,",
    "      (array_agg(l.canonical_chunk_id ORDER BY l.packet_key) FILTER (WHERE l.revision_status = 'PROVEN' AND l.membership_status IN ('EXACT_SINGLE_MEMBER', 'EXACT_MULTI_MEMBER') AND l.canonical_chunk_id = c.chunk_id AND l.source_revision = c.source_revision AND b.canonical_source_ref IS NOT NULL))[1] AS candidate_id,",
    "      (array_agg(b.canonical_source_ref ORDER BY l.packet_key) FILTER (WHERE l.revision_status = 'PROVEN' AND l.membership_status IN ('EXACT_SINGLE_MEMBER', 'EXACT_MULTI_MEMBER') AND l.canonical_chunk_id = c.chunk_id AND l.source_revision = c.source_revision AND b.canonical_source_ref IS NOT NULL))[1] AS qualified_source_ref",
    '    FROM public.atlas_packet_chunk_lineage l',
    '    LEFT JOIN public.atlas_workspace_source_bindings b',
    "      ON b.repo_id = 'deeds-web-app'",
    '     AND b.canonical_source_ref = l.source_ref',
    '     AND b.source_revision = l.source_revision',
    '     AND b.workspace_revision = c.workspace_revision',
    '    WHERE l.chunk_row_id = c.id',
    '  ) lineage ON TRUE',
    `  WHERE e.representation_id = '${REPRESENTATION_ID}' AND e.embedding_fp32 IS NOT NULL`,
    filters,
    '  ORDER BY e.created_at ASC, e.source_id ASC',
    paging,
    ') t;',
    'ROLLBACK;',
  ].filter(Boolean).join('\n');
}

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
    const sql = buildProjectionPageSql({ ids: slice, limit: 0, offset: 0 });
    const page = JSON.parse(runPsql(sql) || '[]');
    if (Array.isArray(page) && page.length > 0) rows.push(...page);
  }
} else {
  for (let offset = 0; offset < maxRows; offset += pgPageSize) {
    const pageLimit = Math.min(pgPageSize, maxRows - offset);
    const sql = buildProjectionPageSql({ limit: pageLimit, offset });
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
    sourceRef: row.source_ref || null,
    sourceRevision: row.source_revision || null,
    workspaceRevision: row.workspace_revision || null,
    packetKey: row.lineage_binding_status === 'EXACT_UNIQUE_BOUND' ? row.packet_key : null,
    candidateId: row.lineage_binding_status === 'EXACT_UNIQUE_BOUND' ? row.candidate_id : null,
    lineageBindingStatus: row.lineage_binding_status ?? 'NO_PROVEN_LINEAGE',
    provenLineageCount: Number(row.proven_lineage_count ?? 0),
    boundLineageCount: Number(row.bound_lineage_count ?? 0),
    contentHash: row.content_hash,
    contentHashScope: row.content_hash_scope || null,
    contentHashAlgorithm: row.content_hash_algorithm || null,
    inputSha256: row.input_sha256 || null,
    embeddingRevision: row.model_revision,
  });
  const vector = { eg2_256: v256, eg2_768: v768 };
  if (sparse) vector.bm25_code = sparse;
  points.push({
    id,
    vector,
    payload: buildEg2QdrantProjectionPayloadV1(row, {
      representationId: row.representation_id,
      embeddingSchema: EMBEDDING_SCHEMA,
      sparseTokenizerRevision: SPARSE_TOKENIZER_REV,
      projectionRevision: 'pending',
    }),
  });
}

manifestEntries.sort((a, b) => a.pointId.localeCompare(b.pointId));
const sealedProjectionRevision = `sha256:${createHash('sha256')
  .update(JSON.stringify({ collection: COLLECTION, representationId: REPRESENTATION_ID, entries: manifestEntries }))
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
  const requiredServingFields = [
    'workspace_id',
    'workspace_revision',
    'representation_id',
    'representation_revision',
    'embedding_revision',
    'embedding_schema',
    'embedding_model',
    'chunk_id',
    'candidate_id',
    'packet_key',
    'source_ref',
    'source_revision',
    'source_path',
    'file_path',
    'content_hash',
    'chunk_hash',
    'input_sha256',
  ];
  const nonServingQualified = points.filter(({ payload }) =>
    payload.is_current !== true || payload.is_superseded !== false ||
    typeof payload.input_truncated !== 'boolean' ||
    requiredServingFields.some((field) => typeof payload[field] !== 'string' || payload[field].trim() === '')
  );
  if (nonServingQualified.length > 0) {
    throw new Error(
      `EG2_MRL_PROJECTION_NOT_SERVING_QUALIFIED:${nonServingQualified.length}/${points.length}:` +
      'requires current source admission, exact packet/chunk lineage, and registered representation scope',
    );
  }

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

  const expectedById = new Map(points.map((p) => [p.id, p.payload]));
  const expectedIds = new Set(expectedById.keys());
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
          matchesEg2QdrantProjectionPayloadReadbackV1(expectedById.get(pt.id), pt.payload)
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
          matchesEg2QdrantProjectionPayloadReadbackV1(expectedById.get(pt.id), pt.payload)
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

const outPath = receiptArg
  ? path.resolve(REPO_ROOT, receiptArg)
  : path.join(REPO_ROOT, '.tmp', 'atlas', 'eg2-mrl-batch-projection-receipt-v1.json');
const tmpRoot = path.join(REPO_ROOT, '.tmp');
const relativeToTmp = path.relative(tmpRoot, outPath);
if (!relativeToTmp || relativeToTmp === '..' || relativeToTmp.startsWith(`..${path.sep}`) || path.isAbsolute(relativeToTmp)) {
  throw new Error('EG2_PROJECTION_RECEIPT_MUST_BE_WRITTEN_UNDER_TMP');
}
mkdirSync(path.dirname(outPath), { recursive: true });
const receipt = {
  schema: 'atlas.eg2-mrl-batch-projection.v1',
  mode: apply ? 'APPLY_BATCH_PROJECTION' : 'DRY_RUN',
  collection: COLLECTION,
  representationId: REPRESENTATION_ID,
  workspaceRevisionSource: 'per-point codebase_chunk_index.workspace_revision',
  sourceRevisionSource: 'per-point codebase_chunk_index.source_revision',
  currentnessPolicy: 'UNRESOLVED_UNTIL_SOURCE_BINDING_AND_WORKSPACE_ADMISSION',
  projectionRevision: sealedProjectionRevision,
  snapshotPreImage: snapshotName,
  pg18RowsRead: rows.length,
  pointsPrepared: points.length,
  lineageBindingCounts: rows.reduce((counts, row) => {
    const key = row.lineage_binding_status ?? 'NO_PROVEN_LINEAGE';
    counts[key] = (counts[key] ?? 0) + 1;
    return counts;
  }, {}),
  exactUniqueBoundLineageRows: rows.filter((row) => row.lineage_binding_status === 'EXACT_UNIQUE_BOUND').length,
  pointsUpserted: upserted,
  qdrantReadbackPointsCount: readbackPointsCount,
  qdrantReadbackVerifiedCount: readbackVerifiedCount,
  pgBindingUpdated,
  writesPerformed: apply && upserted > 0,
  canonicalAuthority: false,
};
writeFileSync(outPath, JSON.stringify(receipt, null, 2), 'utf8');
console.log(JSON.stringify({ ...receipt, reportPath: path.relative(REPO_ROOT, outPath).replaceAll('\\', '/') }, null, 2));
