import { createHash } from 'node:crypto';
import { sourceBytesMatchRevisionV1 } from './source-byte-revision-v1.mjs';
import { formatEg2DocumentInputV1 } from './eg2-rechunk-plan-v1.mjs';
import { qualifyNormalizedLineEndingSpanV1, verifyNormalizedLineEndingSpanReadbackV1 } from './chunk-source-span-v1.mjs';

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

// Proposed content identity of the existing registry row. This digest alone
// does not attest that any Qdrant point was produced from that representation.
export function proposeEg2RegistryRepresentationRevisionV1(row) {
  const keys = ['representation_id', 'schema_version', 'upstream_model_id', 'upstream_revision',
    'tokenizer_revision', 'artifact_digest', 'native_dimensions', 'output_dimensions', 'dimension_method',
    'normalization', 'pooling', 'quantization', 'input_role', 'prompt_template_id',
    'prompt_template_revision', 'max_input_tokens', 'truncation_policy'];
  if (!row || keys.some(k => row[k] == null || String(row[k]).trim() === '')
    || !/^sha256:[a-f0-9]{64}$/.test(row.artifact_digest) || !/^sha256:[a-f0-9]{64}$/.test(row.tokenizer_revision)
    || !/^eg2-trt-epcontext@sha256:[a-f0-9]{64}$/.test(row.upstream_revision)
    || row.upstream_model_id !== 'google/embeddinggemma-2' || row.normalization !== 'L2'
    || Number(row.native_dimensions) !== 768 || ![512, 768].includes(Number(row.output_dimensions))) {
    throw new Error('EG2_REGISTRY_REPRESENTATION_METADATA_UNQUALIFIED');
  }
  const h = createHash('sha256');
  for (const value of ['atlas.eg2-registry-representation-revision.v1', ...keys.map(k => String(row[k]))]) {
    const bytes = Buffer.from(value, 'utf8');
    const size = Buffer.alloc(4); size.writeUInt32BE(bytes.length);
    h.update(size).update(bytes);
  }
  return 'sha256:' + h.digest('hex');
}

// Same recipe identity as eg2_projection_revision in
// project_pg18_to_qdrant_turbo16_v1.py. Workspace and source revisions are
// independent of this transform identity.
export function eg2Turbo8Mrl512RecipeRevisionV1() {
  const recipe = {
    outputs: [{ dimensions: 768, transform: 'identity' }, { dimensions: 512, transform: 'prefix-truncate-l2-normalize' }],
    qdrantDatatype: 'turbo8',
    schema: 'atlas.eg2-mrl-prefix-projection.v1',
    sourceRepresentation: MRL512_PARENT_REPRESENTATION_ID,
    vectorName: 'content',
  };
  return 'sha256:' + createHash('sha256').update(JSON.stringify(recipe)).digest('hex');
}

/** Turbo8 payload identity fields. The content-addressed recipe revision must be
 * supplied by its owner; a recipe digest cannot stand in for that version. */
export function checkEg2Turbo8RegistryRevisionV1(observed, expected, projection) {
  if (!observed) return 'REPRESENTATION_REVISION_MISSING';
  if (observed === projection) return 'REPRESENTATION_PROJECTION_IDENTITY_COLLISION';
  if (observed !== expected) return 'REGISTRY_REPRESENTATION_REVISION_MISMATCH';
  return null;
}

export function buildEg2Turbo8RevisionFieldsV1({ representationRevision, projectionRevision, dimensions }) {
  if (!/^sha256:[a-f0-9]{64}$/.test(representationRevision ?? '')
    || representationRevision === projectionRevision || projectionRevision !== eg2Turbo8Mrl512RecipeRevisionV1()
    || ![512, 768].includes(dimensions)) throw new Error('EG2_TURBO8_REPRESENTATION_REVISION_MISMATCH');
  return {
    representation_revision: representationRevision,
    projection_revision: projectionRevision,
    projection_input_owner: EG2_TURBO8_FP32_INPUT_OWNER_V1,
    projection_input_precision: 'FP32',
    ...(dimensions === 512 ? { mrl_transform_revision: MRL512_TRANSFORM_REVISION,
      mrl_parent_representation_id: MRL512_PARENT_REPRESENTATION_ID } : {}),
  };
}

/** Compare a projection to the exact admitted source before proposing metadata.
 * The recipe digest is not proof that a historical point used that recipe.
 */
export function assessEg2Turbo8CanaryPointV1({ point, candidate, canonical, dimensions, cosine }) {
  const payload = point?.payload;
  if (!payload || !candidate || !canonical || ![512, 768].includes(dimensions)) return 'IDENTITY_MISSING';
  const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
  if (point.id !== candidate.chunkId || typeof candidate.sourceRef !== 'string' || !candidate.sourceRef
    || !digest(candidate.contentHash) || !digest(candidate.inputSha256)
    || candidate.contentHash !== canonical.content_hash || candidate.inputSha256 !== canonical.input_sha256
    || typeof candidate.embeddingRevision !== 'string' || !/^eg2-trt-epcontext@sha256:[a-f0-9]{64}$/.test(candidate.embeddingRevision)
    || candidate.embeddingRevision !== canonical.model_revision
    || candidate.projectionInputOwner !== EG2_TURBO8_FP32_INPUT_OWNER_V1 || candidate.projectionInputPrecision !== 'FP32') return 'SOURCE_OR_REPRESENTATION_MISMATCH';
  if (payload.pg_id !== candidate.chunkId || canonical.id !== candidate.chunkId
    || payload.source_ref !== candidate.sourceRef || canonical.source_ref !== candidate.sourceRef
    || payload.source_revision !== candidate.sourceRevision || canonical.source_revision !== candidate.sourceRevision
    || payload.content_hash !== canonical.content_hash || payload.model_revision !== canonical.model_revision
    || payload.input_sha256 !== canonical.input_sha256
    || payload.representation_id !== MRL512_PARENT_REPRESENTATION_ID + (dimensions === 512 ? '_mrl512' : '')) return 'SOURCE_OR_REPRESENTATION_MISMATCH';
  if (!/^sha256:[a-f0-9]{64}$/.test(candidate.workspaceRevision ?? '')
    || !/^sha256:[a-f0-9]{64}$/.test(candidate.sourceRevision ?? '')
    || candidate.lineageBindingStatus !== 'EXACT_UNIQUE_BOUND'
    || candidate.provenLineageCount !== 1 || candidate.boundLineageCount !== 1) return 'SOURCE_ADMISSION_UNQUALIFIED';
  if (!Number.isFinite(cosine) || cosine < 0.999) return 'VECTOR_PARITY_FAILED';
  return 'CANARY_METADATA_PROPOSAL_ONLY';
}

/** Read-only change proposal, including the pre-image needed for a future
 * conditional writer. No registry revision is inferred from the recipe hash.
 */
export function proposeEg2Turbo8CanaryMetadataV1(input) {
  const state = assessEg2Turbo8CanaryPointV1(input);
  if (state !== 'CANARY_METADATA_PROPOSAL_ONLY') return { state, proposal: null };
  const { point, candidate, dimensions } = input;
  if (typeof point.id !== 'string' || !point.id || typeof input.workspaceId !== 'string' || !input.workspaceId) {
    return { state: 'POINT_OR_WORKSPACE_ID_MISSING', proposal: null };
  }
  return { state, proposal: {
    pointId: point.id, chunkId: candidate.chunkId, sourceRevision: candidate.sourceRevision,
    priorWorkspaceRevision: point.payload.workspace_revision ?? null,
    proposedPayload: {
      workspace_id: input.workspaceId, workspace_revision: candidate.workspaceRevision,
      representation_revision: null,
      projection_revision: eg2Turbo8Mrl512RecipeRevisionV1(),
      projection_input_owner: EG2_TURBO8_FP32_INPUT_OWNER_V1, projection_input_precision: 'FP32',
      ...(dimensions === 512 ? { mrl_transform_revision: MRL512_TRANSFORM_REVISION,
        mrl_parent_representation_id: MRL512_PARENT_REPRESENTATION_ID } : {}),
    },
    representationRevision: null, registryAdmission: 'REQUIRED',
  } };
}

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
/** Independent byte diagnostics only. A match never grants a workspace binding. */
export function assessEg2Turbo8CurrentSourceBytesV1({sourceBytes, sourceRef, sourceRevision, content, relativePath, inputSha256}) {
  const sourceMatches=sourceBytesMatchRevisionV1(sourceBytes,sourceRevision);
  const span=typeof content==='string'?qualifyNormalizedLineEndingSpanV1({sourceBytes,chunkContent:content,sourceRef}):null;
  const spanVerified=span?.status==='BYTE_MATCH_NOT_ADMITTED' && verifyNormalizedLineEndingSpanReadbackV1({descriptor:span,
    sourceBytes,chunkBytes:Buffer.from(content),expectedSourceRef:sourceRef,expectedSourceRevision:sourceRevision}).verified;
  const inputMatches=typeof content==='string' && typeof relativePath==='string' &&
    createHash('sha256').update(formatEg2DocumentInputV1(relativePath,content)).digest('hex')===inputSha256;
  return {status:sourceMatches?'EXACT_CURRENT_BYTES':'CURRENT_BYTES_CHANGED',byteLength:sourceBytes.byteLength,
    spanVerified:!!spanVerified,inputDigestMatches:inputMatches};
}
