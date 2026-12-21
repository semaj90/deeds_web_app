import { EG2_TURBO8_FP32_INPUT_OWNER_V1, MRL512_TRANSFORM_REVISION,
  MRL512_PARENT_REPRESENTATION_ID } from './eg2-turbo8-projection-input-contract-v1.mjs';

// Metadata screening only. No result establishes historical vector generation or admission.
export function classifyEg2ProjectionLineageV1(point, rows, bindings, mapping) {
  const p = point?.payload ?? {};
  const id = p.pg_id;
  if (typeof id !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(id) || point.id !== id) return 'POINT_ID_INVALID';
  const matches = rows.filter(r => r.id === id && r.representation_id === 'semantic_768_eg2_trt_rtx_v1' && r.model_revision === mapping.modelRevision);
  if (matches.length !== 1) return 'CANONICAL_ROW_MISSING_OR_AMBIGUOUS';
  const r = matches[0];
  if (!r.has_vector || r.input_truncated !== false || !r.input_sha256 || !r.content_hash || !r.source_revision || !r.source_ref)
    return 'CANONICAL_INPUT_UNQUALIFIED';
  for (const [field, expected] of Object.entries({ source_ref: r.source_ref, source_revision: r.source_revision,
    content_hash: r.content_hash, input_sha256: r.input_sha256, model_revision: r.model_revision, representation_id: mapping.representationId })) {
    if (p[field] !== expected) return `PAYLOAD_MISMATCH:${field}`;
  }
  // Historical points may omit chunk_id. pg_id is the physical row join;
  // absence is recorded separately and cannot establish full payload admission.
  if (p.chunk_id != null && p.chunk_id !== r.chunk_id) return 'PAYLOAD_MISMATCH:chunk_id';
  const bound = bindings.filter(b => b.canonical_source_ref === r.source_ref && b.workspace_revision === mapping.workspaceRevision);
  if (bound.length !== 1 || bound[0].source_revision !== r.source_revision || !bound[0].binding_checksum
    || (bound[0].content_digest !== r.source_revision && 'sha256:' + bound[0].content_digest !== r.source_revision)) return 'SOURCE_BINDING_UNVERIFIED';
  if (p.workspace_revision !== mapping.workspaceRevision) return 'WORKSPACE_STAMP_MISMATCH';
  if (['representation_revision','projection_revision','projection_input_owner','projection_input_precision',
    ...(mapping.dimensions === 512 ? ['mrl_transform_revision','mrl_parent_representation_id'] : [])].some(k => !p[k])) return 'PROJECTION_METADATA_MISSING';
  if (p.representation_revision !== mapping.representationRevision || p.projection_revision !== mapping.projectionRevision
    || p.projection_input_owner !== EG2_TURBO8_FP32_INPUT_OWNER_V1 || p.projection_input_precision !== 'FP32'
    || (mapping.dimensions === 512 && (p.mrl_transform_revision !== MRL512_TRANSFORM_REVISION
      || p.mrl_parent_representation_id !== MRL512_PARENT_REPRESENTATION_ID))) return 'PROJECTION_METADATA_MISMATCH';
  return 'METADATA_MATCH_GENERATION_UNPROVEN';
}

// Independent predicates avoid hiding later failures behind the first failure.
export function measureEg2ProjectionEvidenceV1(point, rows, bindings, mapping) {
  const p = point?.payload ?? {};
  const matches = rows.filter(r => r.id === p.pg_id && r.representation_id === 'semantic_768_eg2_trt_rtx_v1' && r.model_revision === mapping.modelRevision);
  const r = matches.length === 1 ? matches[0] : null;
  const sourceMatch = Boolean(r && point.id === p.pg_id && p.source_ref === r.source_ref && p.source_revision === r.source_revision
    && p.content_hash === r.content_hash && p.input_sha256 === r.input_sha256 && p.model_revision === r.model_revision
    && p.representation_id === mapping.representationId);
  const bound = r ? bindings.filter(b => b.canonical_source_ref === r.source_ref && b.workspace_revision === mapping.workspaceRevision) : [];
  const evidence = {
    canonicalInput: Boolean(r?.has_vector && r.input_truncated === false && r.input_sha256 && r.content_hash && r.source_revision),
    payloadSourceIdentity: sourceMatch,
    sourceBinding: Boolean(sourceMatch && bound.length === 1 && bound[0].source_revision === r.source_revision && bound[0].binding_checksum
      && (bound[0].content_digest === r.source_revision || 'sha256:' + bound[0].content_digest === r.source_revision)),
    workspaceStamp: p.workspace_revision === mapping.workspaceRevision,
    representationRevision: p.representation_revision === mapping.representationRevision,
    projectionRevision: p.projection_revision === mapping.projectionRevision,
    chunkIdentity: Boolean(r && p.chunk_id && p.chunk_id === r.chunk_id),
  };
  evidence.metadataIntersection = evidence.canonicalInput && evidence.payloadSourceIdentity && evidence.sourceBinding
    && evidence.workspaceStamp && evidence.representationRevision && evidence.projectionRevision
    && p.projection_input_owner === EG2_TURBO8_FP32_INPUT_OWNER_V1 && p.projection_input_precision === 'FP32'
    && (mapping.dimensions !== 512 || (p.mrl_transform_revision === MRL512_TRANSFORM_REVISION
      && p.mrl_parent_representation_id === MRL512_PARENT_REPRESENTATION_ID));
  return evidence;
}
