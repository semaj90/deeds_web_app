import test from 'node:test';
import assert from 'node:assert/strict';
import { assessGoEg2BindingProbeV1 } from './go-eg2-binding-probe-v1.mjs';

const scope = { workspaceRevision: 'workspace', projectionRevision: 'projection',
  registryRevision: 'registry', candidateRepresentationId: 'canonical' };
function fixture() {
  return { representation_used: 'embeddinggemma2_768', projection_revision: 'projection',
    embedding_model_id: 'model', embedding_model_revision: 'revision',
    query_stage_trace: { pg_reconciled_count: 1, qdrant_candidate_count: 1 },
    chunks: [{ canonical_lineage_status: 'QUALIFIED', workspace_revision: 'workspace',
      projection_revision: 'projection', representation_revision: 'registry',
      representation_id: 'canonical', packet_key: 'packet', source_ref: 'src/file',
      source_revision: 'sha256:' + 'a'.repeat(64), score: 0.8 }] };
}
test('accepts reconciled candidate with matching registry and projection', () => {
  assert.deepEqual(assessGoEg2BindingProbeV1(fixture(), scope), { qualifiedChunkCount: 1, failures: [] });
});
test('rejects substituted identity, nonfinite scores and fallback', () => {
  for (const [key, value] of Object.entries({ workspace_revision: 'other', projection_revision: 'other',
    representation_revision: 'other', representation_id: 'other', score: NaN })) {
    const data = fixture();
    data.chunks[0][key] = value;
    assert.ok(assessGoEg2BindingProbeV1(data, scope).failures.includes('CANDIDATE_BINDING_MISMATCH'));
  }
  const data = fixture();
  data.representation_fallback_reason = 'fallback';
  assert.ok(assessGoEg2BindingProbeV1(data, scope).failures.includes('REPRESENTATION_MISMATCH'));
});
test('rejects duplicate candidates and incomplete reconciliation', () => {
  const data = fixture();
  data.chunks.push(data.chunks[0]);
  assert.ok(assessGoEg2BindingProbeV1(data, scope).failures.includes('DUPLICATE_CANDIDATE'));
  assert.ok(assessGoEg2BindingProbeV1(data, scope).failures.includes('RECONCILIATION_COUNT_MISMATCH'));
});
