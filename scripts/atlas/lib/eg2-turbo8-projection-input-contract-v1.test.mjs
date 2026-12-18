import test from 'node:test';
import assert from 'node:assert/strict';
import { assessEg2Turbo8CanaryPointV1, proposeEg2Turbo8CanaryMetadataV1, eg2Turbo8Mrl512RecipeRevisionV1, buildEg2Turbo8RevisionFieldsV1 } from './eg2-turbo8-projection-input-contract-v1.mjs';

const revision = c => 'sha256:' + c.repeat(64);
const model = 'eg2-trt-epcontext@sha256:' + 'd'.repeat(64);
const candidate = { chunkId: 'chunk', sourceRef: 'src/a', sourceRevision: revision('a'), workspaceRevision: revision('b'),
  contentHash: 'e'.repeat(64), inputSha256: 'f'.repeat(64), embeddingRevision: model,
  projectionInputOwner: 'public.codebase_chunk_eg2_embeddings.embedding_fp32', projectionInputPrecision: 'FP32',
  lineageBindingStatus: 'EXACT_UNIQUE_BOUND', provenLineageCount: 1, boundLineageCount: 1 };
const canonical = { id: 'chunk', source_ref: 'src/a', source_revision: revision('a'), content_hash: candidate.contentHash, model_revision: model, input_sha256: candidate.inputSha256 };
const point = { id: 'chunk', payload: { pg_id: 'chunk', source_ref: 'src/a', source_revision: revision('a'), content_hash: candidate.contentHash,
  model_revision: model, input_sha256: candidate.inputSha256, representation_id: 'semantic_768_eg2_trt_rtx_v1_mrl512', workspace_revision: revision('c') } };
const input = { candidate, canonical, point, dimensions: 512, cosine: 0.99997 };

test('recipe identity agrees with the existing Python recipe', () => {
  assert.equal(eg2Turbo8Mrl512RecipeRevisionV1(), 'sha256:1207d5abc9aee7b9553cdbf050c87287203df71de08047cc45b5ff2bebe2ddce');
});
test('projection payload revision follows the content-addressed writer', () => {
  const fields = buildEg2Turbo8RevisionFieldsV1({ representationRevision: revision('a'), projectionRevision: eg2Turbo8Mrl512RecipeRevisionV1(), dimensions: 512 });
  assert.equal(fields.representation_revision, revision('a'));
  assert.equal(fields.projection_revision, eg2Turbo8Mrl512RecipeRevisionV1());
  assert.equal(fields.mrl_transform_revision, 'eg2-mrl-prefix-l2-f32-v1');
  assert.equal(buildEg2Turbo8RevisionFieldsV1({ representationRevision: revision('a'), projectionRevision: eg2Turbo8Mrl512RecipeRevisionV1(), dimensions: 768 }).mrl_transform_revision, undefined);
  assert.throws(() => buildEg2Turbo8RevisionFieldsV1({ representationRevision: revision('a'), projectionRevision: revision('b'), dimensions: 512 }));
  for (const revision of [null, 0, -1, '7', 'sha256:invalid']) {
    assert.throws(() => buildEg2Turbo8RevisionFieldsV1({ representationRevision: revision, projectionRevision: eg2Turbo8Mrl512RecipeRevisionV1(), dimensions: 512 }));
  }
});
test('proposal retains preimage and never invents a registry version', () => {
  const result = proposeEg2Turbo8CanaryMetadataV1({ ...input, workspaceId: 'workspace' });
  assert.equal(result.proposal.priorWorkspaceRevision, revision('c'));
  assert.equal(result.proposal.proposedPayload.workspace_revision, revision('b'));
  assert.equal(result.proposal.representationRevision, null);
  assert.equal(result.proposal.registryAdmission, 'REQUIRED');
  assert.equal(proposeEg2Turbo8CanaryMetadataV1({ ...input, point: { ...point, id: 'other' } }).proposal, null);
  assert.equal(assessEg2Turbo8CanaryPointV1({ ...input, candidate: { ...candidate, inputSha256: undefined } }), 'SOURCE_OR_REPRESENTATION_MISMATCH');
});
test('historical workspace is never silently promoted by numerical parity', () => {
  assert.equal(assessEg2Turbo8CanaryPointV1(input), 'CANARY_METADATA_PROPOSAL_ONLY');
  assert.equal(point.payload.workspace_revision, revision('c'));
  assert.equal(assessEg2Turbo8CanaryPointV1({ ...input, candidate: { ...candidate, boundLineageCount: 2 } }), 'SOURCE_ADMISSION_UNQUALIFIED');
  assert.equal(assessEg2Turbo8CanaryPointV1({ ...input, canonical: { ...canonical, source_revision: revision('d') } }), 'SOURCE_OR_REPRESENTATION_MISMATCH');
  assert.equal(assessEg2Turbo8CanaryPointV1({ ...input, cosine: NaN }), 'VECTOR_PARITY_FAILED');
  assert.equal(assessEg2Turbo8CanaryPointV1({ ...input, cosine: 0.8 }), 'VECTOR_PARITY_FAILED');
});
