import test from 'node:test';
import { checkEg2Turbo8RegistryRevisionV1 } from './eg2-turbo8-projection-input-contract-v1.mjs';
import assert from 'node:assert/strict';
import { assessEg2Turbo8CanaryPointV1, proposeEg2Turbo8CanaryMetadataV1, eg2Turbo8Mrl512RecipeRevisionV1, buildEg2Turbo8RevisionFieldsV1, proposeEg2RegistryRepresentationRevisionV1 } from './eg2-turbo8-projection-input-contract-v1.mjs';

test('point representation must match the registry and differ from the projection recipe', () => {
  assert.equal(checkEg2Turbo8RegistryRevisionV1(null, 'registry', 'recipe'), 'REPRESENTATION_REVISION_MISSING');
  assert.equal(checkEg2Turbo8RegistryRevisionV1('recipe', 'registry', 'recipe'), 'REPRESENTATION_PROJECTION_IDENTITY_COLLISION');
  assert.equal(checkEg2Turbo8RegistryRevisionV1('other', 'registry', 'recipe'), 'REGISTRY_REPRESENTATION_REVISION_MISMATCH');
  assert.equal(checkEg2Turbo8RegistryRevisionV1('registry', 'registry', 'recipe'), null);
});

test('registry revision proposals bind model, tokenizer and representation metadata', () => {
  const row = { representation_id:'semantic_768_eg2_trt_rtx_v1', schema_version:'v1',
    upstream_model_id:'google/embeddinggemma-2', upstream_revision:'eg2-trt-epcontext@sha256:'+'a'.repeat(64),
    tokenizer_revision:'sha256:'+'b'.repeat(64), artifact_digest:'sha256:'+'c'.repeat(64),
    native_dimensions:768, output_dimensions:768, dimension_method:'IDENTITY', normalization:'L2',
    pooling:'mean', quantization:'f32', input_role:'document', prompt_template_id:'doc',
    prompt_template_revision:'recipe-v1', max_input_tokens:512, truncation_policy:'reject' };
  const revision = proposeEg2RegistryRepresentationRevisionV1(row);
  expectRevision(revision);
  assert.equal(proposeEg2RegistryRepresentationRevisionV1({...row, notes:'changed'}), revision);
  assert.notEqual(proposeEg2RegistryRepresentationRevisionV1({...row, output_dimensions:512}), revision);
  assert.throws(() => proposeEg2RegistryRepresentationRevisionV1({...row, tokenizer_revision:null}));
});

function expectRevision(revision) { assert.match(revision, /^sha256:[a-f0-9]{64}$/); }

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
  assert.throws(() => buildEg2Turbo8RevisionFieldsV1({ representationRevision: eg2Turbo8Mrl512RecipeRevisionV1(),
    projectionRevision: eg2Turbo8Mrl512RecipeRevisionV1(), dimensions: 512 }));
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
import {assessEg2Turbo8CurrentSourceBytesV1} from './eg2-turbo8-projection-input-contract-v1.mjs';
import {createHash} from 'node:crypto';

test('current source, chunk span and formatted input are independent checks', () => {
  const sha = value => createHash('sha256').update(value).digest('hex');
  const sourceBytes = Buffer.from('export const value = 1;\r\n');
  const content = 'export const value = 1;';
  const input = {sourceBytes,sourceRef:'src/a.ts',relativePath:'src/a.ts',content,
    sourceRevision:`sha256:${sha(sourceBytes)}`,inputSha256:sha(`title: src/a.ts | text: ${content}`)};
  assert.deepEqual(assessEg2Turbo8CurrentSourceBytesV1(input),{
    status:'EXACT_CURRENT_BYTES',byteLength:sourceBytes.length,spanVerified:true,inputDigestMatches:true});
  const stale=assessEg2Turbo8CurrentSourceBytesV1({...input,sourceRevision:`sha256:${'f'.repeat(64)}`});
  assert.equal(stale.status,'CURRENT_BYTES_CHANGED');
  assert.equal(stale.spanVerified,false);
  assert.equal(stale.inputDigestMatches,true);
  assert.equal(assessEg2Turbo8CurrentSourceBytesV1({...input,inputSha256:'f'.repeat(64)}).inputDigestMatches,false);
  assert.equal(assessEg2Turbo8CurrentSourceBytesV1({...input,content:'absent'}).spanVerified,false);
});
