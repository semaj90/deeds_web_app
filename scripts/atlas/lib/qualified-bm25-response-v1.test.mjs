import test from 'node:test';
import assert from 'node:assert/strict';
import { assessQualifiedBm25ResponseV1 as assess } from './qualified-bm25-response-v1.mjs';

const scope = { source_ref: 'a', source_revision: 'r', workspace_revision: 'w' };
const row = { ...scope, identity_status: 'PASS', score_type: 'PARADEDB_BM25', canonical_chunk_id: 'c', score: 1 };
const data = { qualified_only: true, qualified_workspace_revision: 'w', lane: 'postgres_bm25', score_type: 'PARADEDB_BM25', results: [row] };
test('only a scoped, qualified BM25 response passes', () => {
  assert.equal(assess({ httpStatus: 200, data, scope }).deployedQualifiedProof, true);
  for (const patch of [{ qualified_only: false }, { qualified_workspace_revision: 'old' }, { lane: 'postgres_fts' },
    { results: [] }, { results: [{ ...row, source_revision: 'old' }] }, { results: [{ ...row, score: NaN }] }]) {
    assert.equal(assess({ httpStatus: 200, data: { ...data, ...patch }, scope }).deployedQualifiedProof, false);
  }
  assert.equal(assess({ httpStatus: 503, data, scope }).deployedQualifiedProof, false);
});
