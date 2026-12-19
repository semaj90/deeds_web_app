import test from 'node:test';
import assert from 'node:assert/strict';
import { assessGoFtsIdentityProofV1 } from './go-fts-identity-proof-v1.mjs';
const hash = 'sha256:' + 'a'.repeat(64);
const row = { id: 'chunk', source_ref: 'src/file', content_hash: hash, workspace_revision: hash,
  source_revision: hash, representation_revision: 1, lineage_binding_checksum: hash,
  lineage_producer_revision: 'producer:v1', packet_key: 'packet', canonical_chunk_id: 'chunk',
  proven_lineage_count: 1, bound_lineage_count: 1, identity_status: 'PASS', identity_reason: '' };
test('requires nonempty, qualified read-only results', () => {
  const response = { results: [row], identity_status: 'PASS', read_only: true };
  assert.equal(assessGoFtsIdentityProofV1(response, 200).status, 'PROVEN');
  for (const bad of [{ ...response, results: [] }, { ...response, read_only: false },
    { ...response, results: [{ ...row, identity_status: 'REVIEW_REQUIRED' }] },
    { ...response, results: [{ ...row, source_revision: '' }] },
    { ...response, results: [{ ...row, packet_key: '' }] },
    { ...response, results: [{ ...row, proven_lineage_count: 2 }] }]) {
    assert.equal(assessGoFtsIdentityProofV1(bad, 200).status, 'REVIEW_REQUIRED');
  }
  assert.equal(assessGoFtsIdentityProofV1(response, 503).status, 'REVIEW_REQUIRED');
});
