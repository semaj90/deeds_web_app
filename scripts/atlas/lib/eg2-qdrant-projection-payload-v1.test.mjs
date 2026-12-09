import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildEg2QdrantProjectionPayloadV1,
  matchesEg2QdrantProjectionPayloadReadbackV1,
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
  projectionRevision: `sha256:${digest('e')}`,
};

test('carries canonical source lineage and never asserts currentness', () => {
  const payload = buildEg2QdrantProjectionPayloadV1(row(), contract);
  assert.equal(payload.pg_id, row().chunk_id);
  assert.equal(payload.source_ref, 'src/example.ts#L1-8');
  assert.equal(payload.source_revision, row().source_revision);
  assert.equal(payload.workspace_revision, row().workspace_revision);
  assert.equal(payload.content_hash_scope, 'CHUNK_UTF8');
  assert.equal(payload.content_hash_algorithm, 'SHA256');
  assert.equal(payload.source_currentness, 'UNRESOLVED');
  assert.equal('is_current' in payload, false);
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
});
