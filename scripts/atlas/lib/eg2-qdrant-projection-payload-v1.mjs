/** Canonical lineage payload for the existing EG2-to-Qdrant projection owner. */

const nullableText = (value) => {
  if (typeof value !== 'string') return null;
  const normalized = value.trim();
  return normalized.length > 0 ? normalized : null;
};

export function buildEg2QdrantProjectionPayloadV1(row, contract) {
  if (!row || typeof row !== 'object') throw new Error('EG2_PROJECTION_ROW_REQUIRED');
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
    sparse_tokenizer_revision: contract.sparseTokenizerRevision,
    input_sha256: nullableText(row.input_sha256),
    input_truncated: Boolean(row.input_truncated),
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
  'sparse_tokenizer_revision',
  'input_sha256',
  'input_truncated',
];

export function matchesEg2QdrantProjectionPayloadReadbackV1(expected, actual) {
  if (!expected || !actual || typeof expected !== 'object' || typeof actual !== 'object') return false;
  return READBACK_FIELDS.every((field) => (actual[field] ?? null) === (expected[field] ?? null));
}
