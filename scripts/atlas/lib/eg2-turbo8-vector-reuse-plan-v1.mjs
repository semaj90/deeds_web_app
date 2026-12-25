/**
 * Pure planning rules for adding already stored EG2 vectors to the paired turbo8 collections.
 * Nothing here performs I/O, and no function returns a request that writes.
 */
import { createHash } from 'node:crypto';
import { qualifyNormalizedLineEndingSpanV1, verifyNormalizedLineEndingSpanReadbackV1 } from './chunk-source-span-v1.mjs';
import { classifyChunkTextInFileV1 } from './chunk-text-in-file-v1.mjs';
import { formatEg2DocumentInputV1 } from './eg2-rechunk-plan-v1.mjs';
import { validateEg2Fp32ProjectionInputV1 } from './eg2-qdrant-projection-payload-v1.mjs';
import {
  buildEg2Turbo8RevisionFieldsV1,
  eg2Turbo8Mrl512RecipeRevisionV1,
  MRL512_PARENT_REPRESENTATION_ID,
} from './eg2-turbo8-projection-input-contract-v1.mjs';

export const EG2_TURBO8_TARGETS_V1 = Object.freeze([
  Object.freeze({ collection: 'codebase_chunks_eg2_768_turbo8', dimensions: 768, representationId: MRL512_PARENT_REPRESENTATION_ID }),
  Object.freeze({ collection: 'codebase_chunks_eg2_mrl512_turbo8', dimensions: 512, representationId: `${MRL512_PARENT_REPRESENTATION_ID}_mrl512` }),
]);
export const CODE_TEXT_MAX_CHARS_V1 = 8192; // same LEFT(content, 8192) as the points already stored

const SHA = /^[0-9a-f]{64}$/;
const REV = /^sha256:[0-9a-f]{64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const sha256Hex = (value) => createHash('sha256').update(value).digest('hex');

/** First failing rule wins, so every excluded row is counted exactly once. */
export function classifyReuseMetadataV1(row, todayRevisionByRef) {
  if (!UUID.test(row.id ?? '')) return 'POINT_ID_NOT_A_PG_UUID';
  if (row.has_fp32 !== true) return 'NO_FP32_VECTOR';
  if (!row.source_ref) return 'CHUNK_HAS_NO_SOURCE_REF';
  if (!todayRevisionByRef.has(row.source_ref)) return 'FILE_NOT_IN_TODAYS_SNAPSHOT';
  if (!REV.test(row.source_revision ?? '')) return 'CHUNK_HAS_NO_SOURCE_REVISION';
  if (todayRevisionByRef.get(row.source_ref) !== row.source_revision) return 'FILE_CHANGED_SINCE_CHUNKING';
  if (row.bound_today !== true) return 'NO_SOURCE_LINK_AT_TODAYS_WORKSPACE';
  if (row.relative_path !== row.source_ref) return 'PATH_DIFFERS_FROM_SOURCE_REF';
  if (row.embedding_content_hash !== row.content_hash) return 'CHUNK_CHANGED_SINCE_EMBEDDING';
  if (!SHA.test(row.content_hash ?? '')) return 'LEGACY_OR_MISSING_CONTENT_HASH';
  if (!SHA.test(row.input_sha256 ?? '')) return 'NO_INPUT_HASH';
  if (row.input_truncated !== false) return 'INPUT_WAS_TRUNCATED';
  return 'ELIGIBLE';
}

/** Recomputes the embedding input hash and checks the vector itself. Returns null when valid. */
export function verifyReuseRowV1(row) {
  if (typeof row.content !== 'string'
    || sha256Hex(formatEg2DocumentInputV1(row.relative_path, row.content)) !== row.input_sha256) return 'INPUT_HASH_MISMATCH';
  try { validateEg2Fp32ProjectionInputV1(row); } catch (error) { return error.message; }
  return null;
}

/** Only text found byte for byte in the bound file may be planned. Near matches keep their own reason. */
export function verifyReuseTextV1(row, file) {
  const found = classifyChunkTextInFileV1({ sourceRef: row.source_ref, content: row.content, file });
  return found === 'EXACT' ? null : found;
}

/**
 * Operator decision 2026-12-24 (task 2.3a): text that differs from its file only in CRLF/LF may be planned.
 * It needs one unambiguous source span, and is always reported as CRLF_TO_LF, never as EXACT.
 */
export function qualifyReuseTextV1(row, file) {
  const refused = verifyReuseTextV1(row, file);
  if (!refused) return { match: 'EXACT' };
  if (refused !== 'TEXT_LINE_ENDINGS_DIFFER') return { refused };
  const input = { sourceBytes: file.bytes, chunkContent: row.content, sourceRef: row.source_ref };
  const span = qualifyNormalizedLineEndingSpanV1(input);
  if (span.method !== 'UNIQUE_CRLF_TO_LF_NORMALIZED_MATCH') return { refused: `LINE_ENDINGS_${span.reason ?? 'SPAN_METHOD_UNEXPECTED'}` };
  const readback = verifyNormalizedLineEndingSpanReadbackV1({ descriptor: span, sourceBytes: file.bytes, chunkBytes: Buffer.from(row.content, 'utf8'),
    expectedSourceRef: row.source_ref, expectedSourceRevision: row.source_revision });
  if (readback.verified !== true) return { refused: `LINE_ENDINGS_${readback.reason}` };
  const { startByte, endByte, rawSpanSha256, chunkContentSha256, chunkRecipeRevision } = span;
  return { match: 'CRLF_TO_LF', span: { startByte, endByte, rawSpanSha256, chunkContentSha256, chunkRecipeRevision } };
}

export function mrl512PrefixV1(vector) {
  const head = vector.slice(0, 512);
  const norm = Math.sqrt(head.reduce((sum, value) => sum + value * value, 0));
  if (!(norm > 0) || !Number.isFinite(norm)) throw new Error('MRL_512_PREFIX_HAS_ZERO_NORM');
  return head.map((value) => value / norm);
}

export function buildReusePayloadV1(row, target, { workspaceId, workspaceRevision, representationRevision }) {
  if (!workspaceId || !REV.test(workspaceRevision ?? '') || row.workspace_revision !== workspaceRevision) {
    throw new Error('WORKSPACE_BINDING_REQUIRED');
  }
  return {
    pg_id: row.id,
    source_ref: row.source_ref,
    symbol: row.symbol ?? null,
    language: row.language ?? null,
    domain_id: row.domain ?? null,
    code_text: [...row.content].slice(0, CODE_TEXT_MAX_CHARS_V1).join(''),
    content_hash: row.content_hash,
    source_revision: row.source_revision,
    workspace_id: workspaceId,
    workspace_revision: workspaceRevision,
    representation_id: target.representationId,
    model_revision: row.model_revision,
    input_sha256: row.input_sha256,
    ...buildEg2Turbo8RevisionFieldsV1({
      representationRevision, projectionRevision: eg2Turbo8Mrl512RecipeRevisionV1(), dimensions: target.dimensions,
    }),
    is_current: true,
    is_superseded: false,
    canonical_authority: false,
  };
}

/** A stored point may only take new metadata when its own identity already matches the database row. */
export function classifyRebindPointV1(point, row, target) {
  if (point.representation_id !== target.representationId) return 'POINT_REPRESENTATION_DIFFERS';
  if (point.model_revision !== row.model_revision) return 'POINT_MODEL_DIFFERS';
  if (point.input_sha256 !== row.input_sha256) return 'POINT_INPUT_HASH_DIFFERS';
  if (point.content_hash !== row.content_hash) return 'POINT_CONTENT_HASH_DIFFERS';
  if (point.source_ref !== row.source_ref || point.source_revision !== row.source_revision) return 'POINT_SOURCE_DIFFERS';
  return 'IDENTITY_MATCHES';
}

/** Fixed-size batches in point-ID order, so a rerun over the same cohort gives the same digests. */
export function planBatchesV1(ids, batchSize) {
  const sorted = [...ids].sort();
  if (new Set(sorted).size !== sorted.length) throw new Error('DUPLICATE_POINT_ID');
  const batches = [];
  for (let i = 0; i < sorted.length; i += batchSize) {
    const slice = sorted.slice(i, i + batchSize);
    batches.push({ ordinal: batches.length, points: slice.length, firstId: slice[0], lastId: slice.at(-1), idsSha256: sha256Hex(slice.join('\n')) });
  }
  return batches;
}

/** Blockers for the search cutover, kept apart from whether the add itself is well formed. */
export function assessServingV1({ mappings, workspaceRevision, restampPoints }) {
  const blockers = [];
  for (const target of EG2_TURBO8_TARGETS_V1) {
    const mapping = mappings.find((m) => m.collection_name === target.collection && m.vector_name === 'content');
    if (!mapping) blockers.push(`MAPPING_MISSING:${target.collection}`);
    else if (mapping.workspace_revision !== workspaceRevision) blockers.push(`MAPPING_BOUND_TO_OTHER_WORKSPACE:${target.collection}:${mapping.workspace_revision}`);
  }
  if (restampPoints > 0) blockers.push(`EXISTING_POINTS_NEED_TODAYS_WORKSPACE_REVISION:${restampPoints}`);
  return blockers;
}
