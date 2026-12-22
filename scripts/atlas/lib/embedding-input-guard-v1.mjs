export function requireNonEmptyEmbeddingTextV1(text, label = 'embedding input') {
  if (typeof text !== 'string' || text.trim().length === 0) {
    throw new Error(`EMPTY_EMBEDDING_INPUT:${label}`);
  }
  return text;
}

export function requireNonEmptyEmbeddingBatchV1(texts, label = 'embedding inputs') {
  if (!Array.isArray(texts) || texts.length === 0) {
    throw new Error(`EMPTY_EMBEDDING_BATCH:${label}`);
  }
  return texts.map((text, index) => requireNonEmptyEmbeddingTextV1(text, `${label}[${index}]`));
}

export function isNonRetryableEmbeddingInputErrorV1(error) {
  return error instanceof Error && error.message.startsWith('EMPTY_EMBEDDING_INPUT:');
}

export function isValidEmbeddingVectorV1(vector, dimensions = 768) {
  return Array.isArray(vector)
    && vector.length === dimensions
    && vector.every((value) => Number.isFinite(value))
    // A zero vector has no direction, so cosine distance on it is meaningless.
    && vector.some((value) => value !== 0);
}

/** EG2 vectors are L2-normalized; fp32 rounding stays far inside this. */
export const EG2_UNIT_NORM_TOLERANCE_V1 = 1e-3;

/**
 * Checks one worker response before any row is written. Refuses the whole batch on a vector that
 * is malformed or not unit length, or when different untruncated inputs came back bit-identical
 * (the signature of a placeholder or stuck worker). Truncated inputs can legitimately collide.
 */
export function assertEg2WorkerBatchVectorsV1(vectors, { inputSha256s, truncated }, dimensions = 768) {
  if (!Array.isArray(vectors) || vectors.length !== inputSha256s.length || truncated.length !== inputSha256s.length) {
    throw new Error('EG2_WORKER_BATCH_SHAPE_MISMATCH');
  }
  const seen = new Map();
  vectors.forEach((vector, index) => {
    if (!isValidEmbeddingVectorV1(vector, dimensions)) throw new Error(`EG2_INVALID_EMBEDDING_VECTOR index=${index}`);
    const norm = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0));
    if (Math.abs(norm - 1) > EG2_UNIT_NORM_TOLERANCE_V1) {
      throw new Error(`EG2_VECTOR_NOT_UNIT_NORM index=${index} norm=${norm}`);
    }
    if (truncated[index] !== false) return;
    const key = vector.join(',');
    const prior = seen.get(key);
    if (prior !== undefined && prior !== inputSha256s[index]) {
      throw new Error(`EG2_IDENTICAL_VECTORS_FOR_DISTINCT_INPUTS index=${index}`);
    }
    seen.set(key, inputSha256s[index]);
  });
}
