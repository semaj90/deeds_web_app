/** Canonical lineage payload for the existing EG2-to-Qdrant projection owner. */

const nullableText = (value) => {
  if (typeof value !== 'string') return null;
  const normalized = value.trim();
  return normalized.length > 0 ? normalized : null;
};

const REQUIRED_SERVING_FIELDS = [
  'workspace_id', 'workspace_revision', 'representation_id', 'representation_revision',
  'embedding_revision', 'embedding_schema', 'embedding_model', 'chunk_id', 'candidate_id',
  'packet_key', 'source_ref', 'source_revision', 'source_path', 'file_path',
  'content_hash', 'chunk_hash', 'input_sha256',
];

const SHA256_REVISION = /^sha256:[0-9a-f]{64}$/i;
const SHA256 = /^[0-9a-f]{64}$/i;
const EG2_RTX_MODEL_REVISION = /^eg2-trt-epcontext@sha256:[0-9a-f]{64}$/i;
export const EG2_FP32_PROJECTION_INPUT_OWNER_V1 = 'public.codebase_chunk_eg2_embeddings.embedding_fp32';
export const EG2_FP32_PROJECTION_INPUT_PRECISION_V1 = 'FP32';

export function isEg2ProjectionServingQualifiedV1(payload) {
  if (!payload || payload.is_current !== true || payload.is_superseded !== false || payload.input_truncated !== false) return false;
  if (!REQUIRED_SERVING_FIELDS.every((field) => typeof payload[field] === 'string' && payload[field].trim() !== '')) return false;
  if (payload.projection_input_owner !== EG2_FP32_PROJECTION_INPUT_OWNER_V1
    || payload.projection_input_precision !== EG2_FP32_PROJECTION_INPUT_PRECISION_V1) return false;
  return payload.representation_id === 'semantic_768_eg2_trt_rtx_v1'
    && payload.embedding_model === 'google/embeddinggemma-2'
    && payload.embedding_schema === 'eg2-mrl-v1'
    && payload.embedding_dimension === 768
    && SHA256_REVISION.test(payload.workspace_revision)
    && SHA256_REVISION.test(payload.source_revision)
    && SHA256_REVISION.test(payload.representation_revision)
    && EG2_RTX_MODEL_REVISION.test(payload.embedding_revision)
    && SHA256.test(payload.content_hash)
    && payload.chunk_hash === payload.content_hash
    && SHA256.test(payload.input_sha256)
    && payload.source_path === payload.file_path;
}

/** Parse and gate the original PG18 FP32 vector before any MRL/quantized projection. */
export function validateEg2Fp32ProjectionInputV1(row) {
  if (!row || typeof row !== 'object') throw new Error('EG2_FP32_PROJECTION_ROW_REQUIRED');
  if (row.representation_id !== 'semantic_768_eg2_trt_rtx_v1') {
    throw new Error('EG2_FP32_REPRESENTATION_MISMATCH');
  }
  if (typeof row.model_revision !== 'string' || !EG2_RTX_MODEL_REVISION.test(row.model_revision)) {
    throw new Error('EG2_FP32_MODEL_REVISION_UNQUALIFIED');
  }
  if (typeof row.source_revision !== 'string' || !SHA256_REVISION.test(row.source_revision)
    || typeof row.workspace_revision !== 'string' || !SHA256_REVISION.test(row.workspace_revision)
    || typeof row.input_sha256 !== 'string' || !SHA256.test(row.input_sha256)
    || row.input_truncated !== false) {
    throw new Error('EG2_FP32_LINEAGE_OR_INPUT_UNQUALIFIED');
  }
  let vector;
  try {
    vector = typeof row.embedding_text === 'string' ? JSON.parse(row.embedding_text) : row.embedding_text;
  } catch {
    throw new Error('EG2_FP32_VECTOR_ENCODING_INVALID');
  }
  if (!Array.isArray(vector) || vector.length !== 768
    || vector.some((value) => typeof value !== 'number' || !Number.isFinite(value))) {
    throw new Error('EG2_FP32_VECTOR_SHAPE_OR_VALUE_INVALID');
  }
  let normSquared = 0;
  for (const value of vector) normSquared += value * value;
  const norm = Math.sqrt(normSquared);
  if (!Number.isFinite(norm) || Math.abs(norm - 1) > 0.002) {
    throw new Error('EG2_FP32_VECTOR_NOT_NORMALIZED');
  }
  return vector;
}

export function buildEg2QdrantProjectionPayloadV1(row, contract) {
  if (!row || typeof row !== 'object') throw new Error('EG2_PROJECTION_ROW_REQUIRED');
  if (contract?.projectionInputOwner !== EG2_FP32_PROJECTION_INPUT_OWNER_V1
    || contract?.projectionInputPrecision !== EG2_FP32_PROJECTION_INPUT_PRECISION_V1) {
    throw new Error('EG2_PROJECTION_FP32_INPUT_CONTRACT_REQUIRED');
  }
  for (const [field, value] of Object.entries({
    sourceId: row.chunk_id,
    representationId: contract?.representationId,
    modelRevision: row.model_revision,
    embeddingSchema: contract?.embeddingSchema,
    sparseTokenizerRevision: contract?.sparseTokenizerRevision,
    projectionRevision: contract?.projectionRevision,
  })) {
    if (typeof value !== 'string' || value.trim().length === 0) {
      throw new Error(`EG2_PROJECTION_IDENTITY_REQUIRED:${field}`);
    }
  }

  const contentHash = nullableText(row.content_hash)?.toLowerCase() ?? null;
  const embeddingContentHash = nullableText(row.embedding_content_hash)?.toLowerCase() ?? null;
  if (!contentHash || !/^[0-9a-f]{64}$/.test(contentHash)) {
    throw new Error('EG2_PROJECTION_CANONICAL_CONTENT_HASH_INVALID');
  }
  if (embeddingContentHash !== contentHash) {
    throw new Error('EG2_PROJECTION_EMBEDDING_CONTENT_HASH_MISMATCH');
  }
  const lineageBindingStatus = nullableText(row.lineage_binding_status) ?? 'NO_PROVEN_LINEAGE';
  const packetKey = lineageBindingStatus === 'EXACT_UNIQUE_BOUND' ? nullableText(row.packet_key) : null;
  const candidateId = lineageBindingStatus === 'EXACT_UNIQUE_BOUND' ? nullableText(row.candidate_id) : null;
  if (lineageBindingStatus === 'EXACT_UNIQUE_BOUND' && (!packetKey || !candidateId)) {
    throw new Error('EG2_PROJECTION_LINEAGE_IDENTITY_INCOMPLETE');
  }

  return {
    pg_id: row.chunk_id,
    chunk_id: row.chunk_id,
    source_ref: nullableText(row.source_ref),
    source_path: nullableText(row.relative_path),
    domain_id: nullableText(row.domain),
    chunk_hash: contentHash,
    content_hash: contentHash,
    content_hash_scope: nullableText(row.content_hash_scope),
    content_hash_algorithm: nullableText(row.content_hash_algorithm),
    source_revision: nullableText(row.source_revision),
    workspace_revision: nullableText(row.workspace_revision),
    packet_key: packetKey,
    candidate_id: candidateId,
    lineage_binding_status: lineageBindingStatus,
    proven_lineage_count: Number.isInteger(Number(row.proven_lineage_count))
      ? Number(row.proven_lineage_count)
      : 0,
    bound_lineage_count: Number.isInteger(Number(row.bound_lineage_count))
      ? Number(row.bound_lineage_count)
      : 0,
    source_currentness: 'UNRESOLVED',
    representation_id: contract.representationId,
    representation_revision: contract.projectionRevision,
    embedding_model: 'google/embeddinggemma-2',
    embedding_revision: row.model_revision,
    embedding_schema: contract.embeddingSchema,
    embedding_dimension: 768,
    projection_input_owner: EG2_FP32_PROJECTION_INPUT_OWNER_V1,
    projection_input_precision: EG2_FP32_PROJECTION_INPUT_PRECISION_V1,
    sparse_tokenizer_revision: contract.sparseTokenizerRevision,
    input_sha256: nullableText(row.input_sha256),
    input_truncated: typeof row.input_truncated === 'boolean' ? row.input_truncated : null,
  };
}

const READBACK_FIELDS = [
  'pg_id',
  'chunk_id',
  'source_ref',
  'source_path',
  'domain_id',
  'chunk_hash',
  'content_hash',
  'content_hash_scope',
  'content_hash_algorithm',
  'source_revision',
  'workspace_revision',
  'packet_key',
  'candidate_id',
  'lineage_binding_status',
  'proven_lineage_count',
  'bound_lineage_count',
  'source_currentness',
  'representation_id',
  'representation_revision',
  'embedding_model',
  'embedding_revision',
  'embedding_schema',
  'embedding_dimension',
  'projection_input_owner',
  'projection_input_precision',
  'sparse_tokenizer_revision',
  'input_sha256',
  'input_truncated',
];

export function matchesEg2QdrantProjectionPayloadReadbackV1(expected, actual) {
  if (!expected || !actual || typeof expected !== 'object' || typeof actual !== 'object') return false;
  return READBACK_FIELDS.every((field) => (actual[field] ?? null) === (expected[field] ?? null));
}
