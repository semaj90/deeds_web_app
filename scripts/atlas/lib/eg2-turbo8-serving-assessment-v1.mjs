import { eg2Turbo8Mrl512RecipeRevisionV1, proposeEg2RegistryRepresentationRevisionV1 } from './eg2-turbo8-projection-input-contract-v1.mjs';

// Read-only mirror of the serving identity checks. Passing does not authorize writes.
export function assessEg2Turbo8ServingMappingV1(row, base, representation) {
  const b = row.binding ?? {};
  const required = ['projectionRevision','representationRevision','embeddingModelId','embeddingModelRevision','modelRevision',
    'mrlTransformRevision','mrlParentRepresentationId','projectionInputOwner','projectionInputPrecision'];
  const missingBindingFields = required.filter(k => b[k] == null || b[k] === '');
  const failures = [];
  const allowed = new Set(['schema', ...required, 'datatype', 'pointsCountObserved',
    'qualifiedRevisionPoints', 'nullRevisionPoints']);
  if (Object.keys(b).some(k => !allowed.has(k)) || (b.datatype != null && b.datatype !== 'turbo8') ||
      ['pointsCountObserved','qualifiedRevisionPoints','nullRevisionPoints'].some(k =>
        b[k] != null && (!Number.isSafeInteger(b[k]) || b[k] < 0))) failures.push('BINDING_WIRE_CONTRACT');
  if (!/^sha256:[a-f0-9]{64}$/.test(row.workspace_revision ?? '')) failures.push('WORKSPACE_REVISION');
  const expected = {
    codebase_chunks_eg2_768_turbo8: [768, 'semantic_768_eg2_trt_rtx_v1'],
    codebase_chunks_eg2_mrl512_turbo8: [512, 'semantic_768_eg2_trt_rtx_v1_mrl512'],
  }[row.collection_name];
  if (!expected || row.dimensions !== expected[0] || row.representation_id !== expected[1] ||
      row.vector_name !== 'content' || row.payload_schema_version !== 'eg2-turbo8-v1' ||
      row.distance_metric !== 'Cosine' || row.verification_status !== 'PROVENANCE_CONFIRMED' ||
      !row.payload_sample_verified || row.verified_dimensions !== row.dimensions) failures.push('MAPPING_SQL_GATE');
  let registryRevision = null;
  try { registryRevision = proposeEg2RegistryRepresentationRevisionV1(representation); }
  catch { failures.push('REPRESENTATION_REGISTRY_UNQUALIFIED'); }
  if (!base || !representation || representation.representation_id !== row.representation_id ||
      !['SAMPLE_VERIFIED','PRODUCTION_VERIFIED'].includes(representation.verification_status) ||
      !['SAMPLE_VERIFIED','PRODUCTION_VERIFIED'].includes(base.verification_status) ||
      Number(base.native_dimensions) !== 768 || Number(base.output_dimensions) !== 768 || base.normalization !== 'L2' ||
      Number(representation.native_dimensions) !== 768 || representation.normalization !== 'L2' ||
      !/^sha256:[a-f0-9]{64}$/.test(representation.artifact_digest ?? '') ||
      !/^sha256:[a-f0-9]{64}$/.test(representation.tokenizer_revision ?? '') ||
      representation.output_dimensions !== row.dimensions ||
      ['upstream_model_id','upstream_revision','tokenizer_revision','artifact_digest','prompt_template_revision']
        .some(k => representation[k] !== base[k])) failures.push('REGISTRY_IDENTITY_MISMATCH');
  if (b.schema !== 'atlas.eg2-turbo8-projection-binding.v1') failures.push('BINDING_SCHEMA');
  if (b.projectionRevision !== eg2Turbo8Mrl512RecipeRevisionV1()) failures.push('PROJECTION_REVISION');
  if (!registryRevision || b.representationRevision !== registryRevision ||
      b.representationRevision === b.projectionRevision) failures.push('REPRESENTATION_REVISION');
  if (!base || !base.prompt_template_revision || b.embeddingModelId !== base.upstream_model_id ||
      b.modelRevision !== base.upstream_revision || b.embeddingModelRevision !== base.prompt_template_revision)
    failures.push('MODEL_OR_RECIPE_IDENTITY');
  if (b.mrlTransformRevision !== 'eg2-mrl-prefix-l2-f32-v1' ||
      b.mrlParentRepresentationId !== 'semantic_768_eg2_trt_rtx_v1') failures.push('MRL_TRANSFORM');
  if (b.projectionInputOwner !== 'public.codebase_chunk_eg2_embeddings.embedding_fp32' ||
      b.projectionInputPrecision !== 'FP32') failures.push('FP32_INPUT_OWNER');
  return { missingBindingFields, failures, registryRevision,
    qualified: missingBindingFields.length === 0 && failures.length === 0 };
}

/** The Go reader requires both mappings at the same workspace fence. */
export function assessEg2Turbo8ServingPairV1(rows, base, representations, workspaceRevision = null) {
  const collections = ['codebase_chunks_eg2_768_turbo8','codebase_chunks_eg2_mrl512_turbo8'];
  const selected = workspaceRevision === null ? rows : rows.filter(r => r.workspace_revision === workspaceRevision);
  const failures = [];
  if (selected.length !== 2 || collections.some(name => selected.filter(r => r.collection_name === name).length !== 1))
    failures.push('MAPPING_PAIR_MISSING_OR_AMBIGUOUS');
  if (new Set(selected.map(r => r.workspace_revision)).size !== 1) failures.push('WORKSPACE_FENCE_MISMATCH');
  const assessments = selected.map(r => assessEg2Turbo8ServingMappingV1(r, base,
    representations.find(x => x.representation_id === r.representation_id)));
  if (assessments.some(a => !a.qualified)) failures.push('MAPPING_UNQUALIFIED');
  // A missing pair has no two identities to compare.
  if (assessments.length === 2 && assessments.every(a => a.registryRevision) &&
      new Set(assessments.map(a => a.registryRevision)).size !== 2) failures.push('REPRESENTATION_REVISION_COLLISION');
  return { qualified: failures.length === 0, failures };
}
