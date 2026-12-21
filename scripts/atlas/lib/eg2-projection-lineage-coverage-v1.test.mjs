import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyEg2ProjectionLineageV1 as classify, measureEg2ProjectionEvidenceV1 as measure } from './eg2-projection-lineage-coverage-v1.mjs';
import { EG2_TURBO8_FP32_INPUT_OWNER_V1, MRL512_TRANSFORM_REVISION, MRL512_PARENT_REPRESENTATION_ID } from './eg2-turbo8-projection-input-contract-v1.mjs';

const id = '0000136c-8cbb-4188-a860-28dce80d3b87';
const mapping = { dimensions: 512, workspaceRevision: 'w', representationId: 'derived', modelRevision: 'm',
  representationRevision: 'r', projectionRevision: 'p' };
const row = { id, representation_id: MRL512_PARENT_REPRESENTATION_ID, model_revision: 'm', has_vector: true,
  input_truncated: false, input_sha256: 'i', content_hash: 'h', source_ref: 'f', source_revision: 's', chunk_id: 'c' };
const binding = { canonical_source_ref: 'f', source_revision: 's', content_digest: 's', binding_checksum: 'b', workspace_revision: 'w' };
const point = { id, payload: { pg_id: id, chunk_id: 'c', source_ref: 'f', source_revision: 's', content_hash: 'h',
  input_sha256: 'i', model_revision: 'm', representation_id: 'derived', workspace_revision: 'w', representation_revision: 'r',
  projection_revision: 'p', projection_input_owner: EG2_TURBO8_FP32_INPUT_OWNER_V1, projection_input_precision: 'FP32',
  mrl_transform_revision: MRL512_TRANSFORM_REVISION, mrl_parent_representation_id: MRL512_PARENT_REPRESENTATION_ID } };

test('metadata match never establishes historical generation or admission', () => {
  assert.equal(classify(point, [row], [binding], mapping), 'METADATA_MATCH_GENERATION_UNPROVEN');
});
test('independent evidence retains source matches when workspace and metadata fail', () => {
  const evidence = measure({ ...point, payload: { ...point.payload, workspace_revision: 'old', projection_revision: null } }, [row], [binding], mapping);
  assert.equal(evidence.payloadSourceIdentity, true);
  assert.equal(evidence.sourceBinding, true);
  assert.equal(evidence.workspaceStamp, false);
  assert.equal(evidence.projectionRevision, false);
});
test('rejects missing, conflicting and ambiguous identities', () => {
  assert.equal(classify(point, [row, row], [binding], mapping), 'CANONICAL_ROW_MISSING_OR_AMBIGUOUS');
  assert.equal(classify(point, [{ ...row, has_vector: false }], [binding], mapping), 'CANONICAL_INPUT_UNQUALIFIED');
  assert.equal(classify({ ...point, payload: { ...point.payload, input_sha256: 'other' } }, [row], [binding], mapping), 'PAYLOAD_MISMATCH:input_sha256');
  assert.equal(classify(point, [row], [binding, binding], mapping), 'SOURCE_BINDING_UNVERIFIED');
  assert.equal(classify({ ...point, payload: { ...point.payload, workspace_revision: 'other' } }, [row], [binding], mapping), 'WORKSPACE_STAMP_MISMATCH');
  assert.equal(classify({ ...point, payload: { ...point.payload, chunk_id: null } }, [row], [binding], mapping), 'METADATA_MATCH_GENERATION_UNPROVEN');
  assert.equal(measure(point, [row], [binding], mapping).metadataIntersection, true);
  assert.equal(measure({ ...point, payload: { ...point.payload, projection_revision: null } }, [row], [binding], mapping).metadataIntersection, false);
  assert.equal(classify({ ...point, payload: { ...point.payload, projection_revision: null } }, [row], [binding], mapping), 'PROJECTION_METADATA_MISSING');
  assert.equal(classify({ ...point, payload: { ...point.payload, mrl_transform_revision: 'other' } }, [row], [binding], mapping), 'PROJECTION_METADATA_MISMATCH');
});
