import test from 'node:test';
import assert from 'node:assert/strict';
import { assessEg2Turbo8ServingMappingV1, assessEg2Turbo8ServingPairV1 } from './eg2-turbo8-serving-assessment-v1.mjs';
import { buildEg2Turbo8BindingV1, eg2Turbo8Mrl512RecipeRevisionV1, proposeEg2RegistryRepresentationRevisionV1 } from './eg2-turbo8-projection-input-contract-v1.mjs';

function fixture(dimensions = 512) {
  const base = {representation_id:'semantic_768_eg2_trt_rtx_v1',schema_version:'v1',
    upstream_model_id:'google/embeddinggemma-2',upstream_revision:'eg2-trt-epcontext@sha256:'+'a'.repeat(64),
    tokenizer_revision:'sha256:'+'b'.repeat(64),artifact_digest:'sha256:'+'c'.repeat(64),
    native_dimensions:768,output_dimensions:768,dimension_method:'IDENTITY',normalization:'L2',
    pooling:'mean',quantization:'f32',input_role:'document',prompt_template_id:'doc',
    prompt_template_revision:'recipe-v1',max_input_tokens:512,truncation_policy:'reject',verification_status:'SAMPLE_VERIFIED'};
  const representation = dimensions === 768 ? base : {...base, representation_id:base.representation_id+'_mrl512',
    output_dimensions:512,dimension_method:'MRL_PREFIX'};
  const binding = buildEg2Turbo8BindingV1({projectionRevisions:[eg2Turbo8Mrl512RecipeRevisionV1()],
    representationRevisions:[proposeEg2RegistryRepresentationRevisionV1(representation)],
    sampleModelRevision:base.upstream_revision},base);
  const row = {collection_name:dimensions === 768 ? 'codebase_chunks_eg2_768_turbo8' : 'codebase_chunks_eg2_mrl512_turbo8',
    representation_id:representation.representation_id, dimensions,vector_name:'content',payload_schema_version:'eg2-turbo8-v1',
    distance_metric:'Cosine',verification_status:'PROVENANCE_CONFIRMED',payload_sample_verified:true,
    verified_dimensions:dimensions,workspace_revision:'sha256:'+'f'.repeat(64),binding};
  return {row,base,representation};
}

test('both mappings bind the exact representation registry digest', () => {
  for (const dim of [768,512]) {
    const {row,base,representation} = fixture(dim);
    assert.equal(assessEg2Turbo8ServingMappingV1(row,base,representation).qualified,true);
    row.binding.representationRevision = 'sha256:'+'d'.repeat(64);
    assert.ok(assessEg2Turbo8ServingMappingV1(row,base,representation).failures.includes('REPRESENTATION_REVISION'));
  }
});
test('missing fields and cross-model mappings fail closed', () => {
  const {row,base,representation} = fixture();
  row.binding = null;
  assert.equal(assessEg2Turbo8ServingMappingV1(row,base,representation).qualified,false);
  const other = {...representation,tokenizer_revision:'sha256:'+'e'.repeat(64)};
  assert.ok(assessEg2Turbo8ServingMappingV1(row,base,other).failures.includes('REGISTRY_IDENTITY_MISMATCH'));
});
test('reports missing document model revision as a missing binding field', () => {
  const {row,base,representation} = fixture();
  delete row.binding.modelRevision;
  const result = assessEg2Turbo8ServingMappingV1(row,base,representation);
  assert.ok(result.missingBindingFields.includes('modelRevision'));
  assert.ok(result.failures.includes('MODEL_OR_RECIPE_IDENTITY'));
  assert.equal(result.qualified,false);
});
test('unknown wire fields, invalid counts and missing workspace fail closed', () => {
  const {row,base,representation} = fixture();
  row.binding.extra = 'unexpected';
  row.binding.pointsCountObserved = -1;
  row.workspace_revision = null;
  const result = assessEg2Turbo8ServingMappingV1(row,base,representation);
  assert.ok(result.failures.includes('BINDING_WIRE_CONTRACT'));
  assert.ok(result.failures.includes('WORKSPACE_REVISION'));
  assert.equal(result.qualified,false);
});
test('matches Go registry dimension, normalization and digest gates for both mappings', () => {
  for (const dim of [768, 512]) {
    const {row, base, representation} = fixture(dim);
    for (const [badBase, badRepresentation] of [
      [{...base, native_dimensions: 512}, representation],
      [{...base, output_dimensions: 512}, representation],
      [{...base, normalization: 'NONE'}, representation],
      [base, {...representation, native_dimensions: 512}],
      [base, {...representation, normalization: 'NONE'}],
      [base, {...representation, artifact_digest: 'unknown'}],
      [base, {...representation, tokenizer_revision: 'unknown'}],
    ]) {
      assert.ok(assessEg2Turbo8ServingMappingV1(row, badBase, badRepresentation)
        .failures.includes('REGISTRY_IDENTITY_MISMATCH'));
    }
  }
});
test('pair requires unique mappings at the same workspace fence', () => {
  const full = fixture(768), mrl = fixture(512);
  const rows = [full.row,mrl.row], reps = [full.base,mrl.representation];
  assert.equal(assessEg2Turbo8ServingPairV1(rows,full.base,reps,full.row.workspace_revision).qualified,true);
  mrl.row.workspace_revision = 'sha256:'+'e'.repeat(64);
  assert.equal(assessEg2Turbo8ServingPairV1(rows,full.base,reps).qualified,false);
  assert.equal(assessEg2Turbo8ServingPairV1(rows,full.base,reps,full.row.workspace_revision).qualified,false);
  assert.equal(assessEg2Turbo8ServingPairV1([full.row,full.row],full.base,reps).qualified,false);
  const absent = assessEg2Turbo8ServingPairV1(rows,full.base,reps,'sha256:'+'0'.repeat(64));
  assert.ok(absent.failures.includes('MAPPING_PAIR_MISSING_OR_AMBIGUOUS'));
  assert.ok(!absent.failures.includes('REPRESENTATION_REVISION_COLLISION'));
});
