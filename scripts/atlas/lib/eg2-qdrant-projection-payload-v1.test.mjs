import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildEg2QdrantProjectionPayloadV1,
  EG2_FP32_PROJECTION_INPUT_OWNER_V1,
  EG2_FP32_PROJECTION_INPUT_PRECISION_V1,
  matchesEg2QdrantProjectionPayloadReadbackV1,
  isEg2ProjectionServingQualifiedV1,
  validateEg2Fp32ProjectionInputV1,
} from './eg2-qdrant-projection-payload-v1.mjs';

const digest = (char) => char.repeat(64);
const row = (overrides = {}) => ({
  chunk_id: '5d2a92ef-0db0-4ce5-9381-907147a2bf20',
  relative_path: 'src/example.ts',
  source_ref: 'src/example.ts#L1-8',
  source_revision: `sha256:${digest('a')}`,
  workspace_revision: `sha256:${digest('b')}`,
  content_hash: digest('c'),
  embedding_content_hash: digest('c'),
  content_hash_scope: 'CHUNK_UTF8',
  content_hash_algorithm: 'SHA256',
  domain: 'retrieval',
  model_revision: 'eg2-model-revision-v1',
  input_sha256: digest('d'),
  input_truncated: false,
  ...overrides,
});
const contract = {
  representationId: 'semantic_768_eg2_trt_rtx_v1',
  embeddingSchema: 'eg2-mrl-v1',
  sparseTokenizerRevision: 'unicode-word-lower-fnv1a32-tf-v1',
  projectionInputOwner: EG2_FP32_PROJECTION_INPUT_OWNER_V1,
  projectionInputPrecision: EG2_FP32_PROJECTION_INPUT_PRECISION_V1,
  projectionRevision: `sha256:${digest('e')}`,
  representationRevision: `sha256:${digest('f')}`,
};

test('carries canonical source lineage and never asserts currentness', () => {
  const payload = buildEg2QdrantProjectionPayloadV1(row(), contract);
  assert.equal(payload.representation_revision, contract.representationRevision);
  assert.equal(payload.projection_revision, contract.projectionRevision);
  assert.equal(payload.pg_id, row().chunk_id);
  assert.equal(payload.source_ref, 'src/example.ts#L1-8');
  assert.equal(payload.source_revision, row().source_revision);
  assert.equal(payload.workspace_revision, row().workspace_revision);
  assert.equal(payload.content_hash_scope, 'CHUNK_UTF8');
  assert.equal(payload.content_hash_algorithm, 'SHA256');
  assert.equal(payload.projection_input_owner, EG2_FP32_PROJECTION_INPUT_OWNER_V1);
  assert.equal(payload.projection_input_precision, EG2_FP32_PROJECTION_INPUT_PRECISION_V1);
  assert.equal(payload.source_currentness, 'UNRESOLVED');
  assert.equal('is_current' in payload, false);
});

test('never substitute projection identity for a missing representation revision', () => {
  const payload = buildEg2QdrantProjectionPayloadV1(row(), { ...contract, representationRevision: null });
  assert.equal(payload.representation_revision, null);
  assert.equal(isEg2ProjectionServingQualifiedV1(payload), false);
  assert.throws(() => buildEg2QdrantProjectionPayloadV1(row(), { ...contract, representationRevision: 'invalid' }),
    /EG2_REPRESENTATION_REVISION_INVALID/);
  assert.throws(() => buildEg2QdrantProjectionPayloadV1(row(), { ...contract, representationRevision: contract.projectionRevision }),
    /EG2_REPRESENTATION_PROJECTION_IDENTITY_COLLISION/);
});

test('preserves missing revision and hash-scope metadata as unavailable', () => {
  const payload = buildEg2QdrantProjectionPayloadV1(row({
    source_revision: null,
    workspace_revision: null,
    content_hash_scope: null,
    content_hash_algorithm: null,
  }), contract);
  assert.equal(payload.source_revision, null);
  assert.equal(payload.workspace_revision, null);
  assert.equal(payload.content_hash_scope, null);
  assert.equal(payload.content_hash_algorithm, null);
  assert.equal(payload.source_currentness, 'UNRESOLVED');
});

test('preserves unknown truncation instead of manufacturing an untruncated input', () => {
  for (const input_truncated of [null, undefined, 'false', 0]) {
    const payload = buildEg2QdrantProjectionPayloadV1(row({ input_truncated }), contract);
    assert.equal(payload.input_truncated, null);
  }
  assert.equal(buildEg2QdrantProjectionPayloadV1(row({ input_truncated: true }), contract).input_truncated, true);
  assert.equal(buildEg2QdrantProjectionPayloadV1(row({ input_truncated: false }), contract).input_truncated, false);
});

test('serving qualification refuses unknown and truncated inputs', () => {
  const fields = ['workspace_id', 'workspace_revision', 'representation_id', 'representation_revision',
    'embedding_revision', 'embedding_schema', 'embedding_model', 'chunk_id', 'candidate_id', 'packet_key',
    'source_ref', 'source_revision', 'source_path', 'file_path', 'content_hash', 'chunk_hash', 'input_sha256'];
  const payload = { ...Object.fromEntries(fields.map((field) => [field, 'fixture'])),
    workspace_id: '3ca2dcc1-9ff5-4a7f-8a1c-9b329d90e5ab',
    workspace_revision: `sha256:${'b'.repeat(64)}`,
    representation_id: 'semantic_768_eg2_trt_rtx_v1',
    representation_revision: `sha256:${'e'.repeat(64)}`,
    projection_revision: `sha256:${'f'.repeat(64)}`,
    embedding_revision: `eg2-trt-epcontext@sha256:${'f'.repeat(64)}`,
    embedding_schema: 'eg2-mrl-v1',
    embedding_model: 'google/embeddinggemma-2',
    source_revision: `sha256:${'a'.repeat(64)}`,
    source_path: 'src/example.ts',
    file_path: 'src/example.ts',
    content_hash: 'c'.repeat(64),
    chunk_hash: 'c'.repeat(64),
    input_sha256: 'd'.repeat(64),
    embedding_dimension: 768,
    projection_input_owner: EG2_FP32_PROJECTION_INPUT_OWNER_V1,
    projection_input_precision: EG2_FP32_PROJECTION_INPUT_PRECISION_V1,
    is_current: true, is_superseded: false, input_truncated: false };
  assert.equal(isEg2ProjectionServingQualifiedV1(payload), true);
  assert.equal(isEg2ProjectionServingQualifiedV1({ ...payload, projection_revision: payload.representation_revision }), false);
  for (const input_truncated of [null, undefined, true, 'false']) {
    assert.equal(isEg2ProjectionServingQualifiedV1({ ...payload, input_truncated }), false);
  }
  assert.equal(isEg2ProjectionServingQualifiedV1({ ...payload, source_revision: '' }), false);
  assert.equal(isEg2ProjectionServingQualifiedV1({ ...payload, representation_id: 'embeddinggemma_300m_768_native_v1' }), false);
  assert.equal(isEg2ProjectionServingQualifiedV1({ ...payload, embedding_model: 'embeddinggemma:latest' }), false);
  assert.equal(isEg2ProjectionServingQualifiedV1({ ...payload, embedding_dimension: 512 }), false);
  assert.equal(isEg2ProjectionServingQualifiedV1({ ...payload, source_revision: 'old-revision' }), false);
  assert.equal(isEg2ProjectionServingQualifiedV1({ ...payload, embedding_revision: 'eg2-model-revision-v1' }), false);
  assert.equal(isEg2ProjectionServingQualifiedV1({ ...payload, input_sha256: 'not-a-digest' }), false);
  assert.equal(isEg2ProjectionServingQualifiedV1({ ...payload, chunk_hash: 'f'.repeat(64) }), false);
  assert.equal(isEg2ProjectionServingQualifiedV1({ ...payload, file_path: 'src/other.ts' }), false);
  assert.equal(isEg2ProjectionServingQualifiedV1({ ...payload, projection_input_precision: 'FP16' }), false);
  assert.equal(isEg2ProjectionServingQualifiedV1({ ...payload, projection_input_owner: 'unknown' }), false);
});

test('carries packet and candidate identity only for an exact unique bound lineage', () => {
  const qualified = buildEg2QdrantProjectionPayloadV1(row({
    packet_key: 'packet:repo:src/example.ts',
    candidate_id: 'chunk:src/example.ts:1-8',
    lineage_binding_status: 'EXACT_UNIQUE_BOUND',
    proven_lineage_count: 1,
    bound_lineage_count: 1,
  }), contract);
  assert.equal(qualified.packet_key, 'packet:repo:src/example.ts');
  assert.equal(qualified.candidate_id, 'chunk:src/example.ts:1-8');
  assert.equal(qualified.lineage_binding_status, 'EXACT_UNIQUE_BOUND');
  assert.equal(qualified.source_currentness, 'UNRESOLVED');
  assert.equal('is_current' in qualified, false);

  const unbound = buildEg2QdrantProjectionPayloadV1(row({
    packet_key: 'must-not-leak',
    candidate_id: 'must-not-leak',
    lineage_binding_status: 'PROVEN_LINEAGE_UNBOUND',
    proven_lineage_count: 1,
    bound_lineage_count: 0,
  }), contract);
  assert.equal(unbound.packet_key, null);
  assert.equal(unbound.candidate_id, null);
});

test('rejects an exact-bound lineage status without both canonical identities', () => {
  assert.throws(
    () => buildEg2QdrantProjectionPayloadV1(row({
      lineage_binding_status: 'EXACT_UNIQUE_BOUND',
      packet_key: 'packet:repo:src/example.ts',
    }), contract),
    /EG2_PROJECTION_LINEAGE_IDENTITY_INCOMPLETE/,
  );
});

test('rejects disagreement between the embedding record and canonical chunk hash', () => {
  assert.throws(
    () => buildEg2QdrantProjectionPayloadV1(row({ embedding_content_hash: digest('f') }), contract),
    /EG2_PROJECTION_EMBEDDING_CONTENT_HASH_MISMATCH/,
  );
});

test('readback compares exact lineage and representation payload fields', () => {
  const expected = buildEg2QdrantProjectionPayloadV1(row(), contract);
  assert.equal(matchesEg2QdrantProjectionPayloadReadbackV1(expected, { ...expected }), true);
  assert.equal(matchesEg2QdrantProjectionPayloadReadbackV1(expected, { ...expected, source_revision: digest('f') }), false);
  assert.equal(matchesEg2QdrantProjectionPayloadReadbackV1(expected, { ...expected, source_currentness: 'CURRENT' }), false);
  assert.equal(matchesEg2QdrantProjectionPayloadReadbackV1(expected, { ...expected, lineage_binding_status: 'EXACT_UNIQUE_BOUND' }), false);
  assert.equal(matchesEg2QdrantProjectionPayloadReadbackV1(expected, { ...expected, projection_input_precision: 'FP16' }), false);
});

test('rejects a projection contract that does not identify FP32 as its input', () => {
  assert.throws(() => buildEg2QdrantProjectionPayloadV1(row(), {
    ...contract,
    projectionInputPrecision: 'HALFVEC',
  }), /EG2_PROJECTION_FP32_INPUT_CONTRACT_REQUIRED/);
});

test('FP32 projection input is validated before any MRL slice is formed', () => {
  const vector = Array(768).fill(1 / Math.sqrt(768));
  const valid = {
    representation_id: 'semantic_768_eg2_trt_rtx_v1',
    model_revision: `eg2-trt-epcontext@sha256:${digest('f')}`,
    source_revision: `sha256:${digest('a')}`,
    workspace_revision: `sha256:${digest('b')}`,
    input_sha256: digest('d'),
    input_truncated: false,
    embedding_text: JSON.stringify(vector),
  };
  assert.equal(validateEg2Fp32ProjectionInputV1(valid).length, 768);
  for (const patch of [
    { representation_id: 'semantic_768_eg2_halfvec_v1' },
    { source_revision: null },
    { input_truncated: true },
    { embedding_text: JSON.stringify(vector.slice(1)) },
    { embedding_text: JSON.stringify([NaN, ...vector.slice(1)]) },
    { embedding_text: JSON.stringify(Array(768).fill(0)) },
  ]) {
    assert.throws(() => validateEg2Fp32ProjectionInputV1({ ...valid, ...patch }));
  }
});
