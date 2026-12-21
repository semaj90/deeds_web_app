import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { proposeExternalDocEg1ProjectionV1 as propose, verifyExternalDocEg1ExistingV1 as verify } from './external-doc-eg1-projection-proposal-v1.mjs';
import { externalDocProjectionPointIdV1 } from './external-doc-projection-readback-v1.mjs';
const hash = s => createHash('sha256').update(s).digest('hex');
function fixture() {
  const vector = JSON.stringify([1, ...Array(767).fill(0)]);
  const rows = [{ chunk_id: 'c1', page_id: 'p1', evidence_revision: 'e1', page_evidence: 'r1',
    page_checksum: 'p-hash', text: 'hello', chunk_checksum: hash('hello'), vector_literal: vector, qdrant_point_id: null },
    { chunk_id: 'c2', vector_literal: null }];
  const manifest = { schema: 'atlas.semantic-doc-embedding-cohort-manifest.v1', representation: 'semantic_768',
    representationRevision: 'eg1-r', model: 'eg1', chunkCount: 1, cohortChecksum: hash('e1\n' + vector + '\n') };
  return { rows, manifest };
}
test('proposes only frozen embedded rows and preserves existing points for verification', () => {
  const { rows, manifest } = fixture();
  const result = propose(rows, manifest, [externalDocProjectionPointIdV1('c1')]);
  assert.equal(result.existingCount, 1);
  assert.equal(result.missingCount, 1);
  assert.equal(result.canary.length, 0);
  assert.equal(result.authorized, false);
  assert.equal(propose(rows, manifest).canary[0].chunkId, 'c1');
});
test('rejects drift, changed bytes, invalid vectors and duplicate identity', () => {
  const { rows, manifest } = fixture();
  assert.throws(() => propose(rows, { ...manifest, cohortChecksum: '0'.repeat(64) }), /COHORT_DRIFT/);
  assert.throws(() => propose([{ ...rows[0], text: 'changed' }, rows[1]], manifest), /SOURCE_IDENTITY/);
  assert.throws(() => propose([...rows, rows[1]], manifest), /DUPLICATE/);
  assert.throws(() => propose(rows, { ...manifest, representation: 'eg2' }), /MANIFEST_INVALID/);
});
test('existing points require independent identity and vector verification', () => {
  const { rows, manifest } = fixture();
  const id = externalDocProjectionPointIdV1('c1');
  const point = { id, vector: JSON.parse(rows[0].vector_literal), payload: {
    chunk_id: 'c1', source_id: 'p1', chunk_evidence_revision: 'e1', source_revision: 'r1',
    chunk_checksum: hash('hello'), text: 'hello', document_checksum: 'p-hash',
    representation_id: manifest.representation, representation_revision: manifest.representationRevision,
    embedding_model_revision: manifest.model,
  } };
  assert.deepEqual(verify(rows, [point], manifest), [String(id)]);
  assert.equal(propose(rows, manifest, verify(rows, [point], manifest)).proposedInsertCount, 0);
  assert.throws(() => verify(rows, [point, point], manifest), /DUPLICATE_POINT/);
  assert.throws(() => verify(rows, [{ ...point, vector: Array(768).fill(0) }], manifest), /CONFLICT/);
});
