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

export const MRL512_TRANSFORM_REVISION = 'eg2-mrl-prefix-l2-f32-v1';
export const MRL512_PARENT_REPRESENTATION_ID = 'semantic_768_eg2_trt_rtx_v1';

/** The eg2_turbo8_binding_v1 object stored in details_jsonb. Exported so the consumer spec tests real output. */
export function buildEg2Turbo8BindingV1(check, baseRepresentation) {
  return {
    schema: 'atlas.eg2-turbo8-projection-binding.v1',
    datatype: 'turbo8',
    projectionRevision: check.projectionRevisions[0],
    representationRevision: check.representationRevisions[0],
    embeddingModelId: baseRepresentation?.upstream_model_id,
    embeddingModelRevision: baseRepresentation?.prompt_template_revision,
    modelRevision: check.sampleModelRevision,
    mrlTransformRevision: MRL512_TRANSFORM_REVISION,
    mrlParentRepresentationId: MRL512_PARENT_REPRESENTATION_ID,
    projectionInputOwner: EG2_TURBO8_FP32_INPUT_OWNER_V1,
    projectionInputPrecision: EG2_TURBO8_FP32_INPUT_PRECISION_V1,
    pointsCountObserved: check.pointsCount,
    qualifiedRevisionPoints: check.qualifiedRevisionPoints,
    nullRevisionPoints: check.nullRevisionPoints,
  };
}

