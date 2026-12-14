export const EG2_TURBO8_FP32_INPUT_OWNER_V1 = 'public.codebase_chunk_eg2_embeddings.embedding_fp32';
export const EG2_TURBO8_FP32_INPUT_PRECISION_V1 = 'FP32';

export function requireExplicitDatabaseUrl(env = process.env) {
  const databaseUrl = typeof env.DATABASE_URL === 'string' ? env.DATABASE_URL.trim() : '';
  if (!databaseUrl) throw new Error('DATABASE_URL_REQUIRED_FOR_EG2_TURBO8_REGISTRATION');
  return databaseUrl;
}

export function classifyEg2Turbo8ProjectionInputV1(payload) {
  if (!payload || typeof payload !== 'object') return 'MISSING';
  const owner = payload.projection_input_owner;
  const precision = payload.projection_input_precision;
  if (typeof owner !== 'string' || !owner.trim() || typeof precision !== 'string' || !precision.trim()) {
    return 'MISSING';
  }
  return owner === EG2_TURBO8_FP32_INPUT_OWNER_V1 && precision === EG2_TURBO8_FP32_INPUT_PRECISION_V1
    ? 'QUALIFIED_FP32'
    : 'MISMATCH';
}
