import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { compareExternalDocReadbackV1, cosineReadbackV1, externalDocFrozenCohortChecksumV1, externalDocProjectionPointIdV1 } from './external-doc-projection-readback-v1.mjs';

const hash = text => createHash('sha256').update(text).digest('hex');
function fixture() {
  const vector = [1, ...Array(767).fill(0)];
  const row = {
    chunk_id: 'chunk', page_id: 'page', evidence_revision: 'sha256:chunk-rev',
    page_evidence: 'sha256:page-rev', chunk_checksum: hash('source'),
    page_checksum: 'page-hash', vector_literal: JSON.stringify(vector), qdrant_point_id: null,
  };
  const id = externalDocProjectionPointIdV1('chunk');
  const point = { id, vector, payload: {
    chunk_id: 'chunk', source_id: 'page', chunk_evidence_revision: 'sha256:chunk-rev',
    source_revision: 'sha256:page-rev', chunk_checksum: row.chunk_checksum,
    document_checksum: 'page-hash', text: 'source', qdrant_point_id: id,
  }};
  return { row, point };
}

test('matches the legacy projection owner and rejects substituted point identity', () => {
  assert.equal(externalDocProjectionPointIdV1('chunk'), 1519341474);
  assert.equal(externalDocProjectionPointIdV1('doc:pgvector:fe883c75f323441d:26'), 5326960);
  const { row, point } = fixture();
  point.id = 'other';
  assert.ok(compareExternalDocReadbackV1(row, point).issues.includes('DERIVED_POINT_ID_MISMATCH'));
});
test('accepts matching identity and normalized direction without claiming stored point ID', () => {
  const { row, point } = fixture();
  point.vector[0] = 2;
  assert.deepEqual(compareExternalDocReadbackV1(row, point), { issues: [], cosine: 1 });
});
test('rejects stale evidence, changed bytes and conflicting point IDs', () => {
  const { row, point } = fixture();
  point.payload.source_revision = 'stale';
  point.payload.text = 'changed';
  row.qdrant_point_id = '8';
  assert.deepEqual(compareExternalDocReadbackV1(row, point).issues,
    ['SOURCE_REVISION_MISMATCH', 'CHUNK_BYTES_MISMATCH', 'STORED_POINT_ID_MISMATCH']);
});
test('rejects invalid vectors and unknown chunks', () => {
  assert.equal(cosineReadbackV1('[1]', [1]), null);
  const { row, point } = fixture();
  point.vector[0] = NaN;
  assert.ok(compareExternalDocReadbackV1(row, point).issues.includes('VECTOR_INVALID'));
  assert.deepEqual(compareExternalDocReadbackV1(null, point).issues, ['CHUNK_NOT_FOUND']);
});
test('rejects a finite but unrelated vector', () => {
  const { row, point } = fixture();
  point.vector = [0, 1, ...Array(766).fill(0)];
  assert.deepEqual(compareExternalDocReadbackV1(row, point).issues, ['VECTOR_DIRECTION_MISMATCH']);
});

test('rejects malformed pgvector components instead of coercing them to zero', () => {
  const vector = [1, ...Array(767).fill(0)];
  for (const invalid of ['', ' ', '0x0', 'Infinity', 'NaN']) {
    const literal = `[1,${invalid},${Array(766).fill('0').join(',')}]`;
    assert.equal(cosineReadbackV1(literal, vector), null);
  }
  assert.equal(cosineReadbackV1(`[1e0,${Array(767).fill('0').join(',')}]`, vector), 1);
});

test('requires the frozen representation identity when supplied', () => {
  const { row, point } = fixture();
  const manifest = { representation: 'semantic_768', representationRevision: 'cohort-v1', model: 'legacy-model' };
  assert.deepEqual(compareExternalDocReadbackV1(row, point, manifest).issues, [
    'REPRESENTATION_ID_MISMATCH', 'REPRESENTATION_REVISION_MISMATCH', 'EMBEDDING_MODEL_REVISION_MISMATCH',
  ]);
  Object.assign(point.payload, { representation_id: manifest.representation,
    representation_revision: manifest.representationRevision, embedding_model_revision: manifest.model });
  assert.deepEqual(compareExternalDocReadbackV1(row, point, manifest).issues, []);
  point.payload.representation_revision = 'other-cohort';
  assert.deepEqual(compareExternalDocReadbackV1(row, point, manifest).issues, ['REPRESENTATION_REVISION_MISMATCH']);
});

test('frozen cohort checksum is row-order stable and excludes rows outside the selected cohort', () => {
  const rows = [
    { evidence_revision: 'b', vector_literal: '[0,1]' },
    { evidence_revision: 'a', vector_literal: '[1,0]' },
  ];
  const first = externalDocFrozenCohortChecksumV1(rows);
  const reversed = externalDocFrozenCohortChecksumV1([...rows].reverse());
  assert.deepEqual(first, reversed);
  assert.equal(first.embeddedRows, 2);
  assert.notEqual(first.checksum, externalDocFrozenCohortChecksumV1([
    ...rows, { evidence_revision: 'outside-cohort', vector_literal: '[0,0]' },
  ]).checksum);
  assert.equal(externalDocFrozenCohortChecksumV1([
    { evidence_revision: 'a', vector_literal: null },
  ]).embeddedRows, 0);
});
