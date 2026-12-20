import test from 'node:test';
import assert from 'node:assert/strict';
import { assessQualifiedBm25ResponseV1 as assess } from './qualified-bm25-response-v1.mjs';

const scope = { source_ref: 'a', source_revision: 'r', workspace_revision: 'w' };
const queryChecksum = `sha256:${'a'.repeat(64)}`;
const row = { ...scope, identity_status: 'PASS', score_type: 'PARADEDB_BM25', canonical_chunk_id: 'c', packet_key: 'p',
  content_hash: `sha256:${'b'.repeat(64)}`, content_hash_recipe: 'fullrepo-source-ordinal-content-sha256-v1', score: 1 };
const data = { qualified_only: true, qualified_workspace_revision: 'w', lane: 'postgres_bm25', score_type: 'PARADEDB_BM25',
  query_checksum: queryChecksum, scorer_revision: 'pg-search-bm25-v1', read_only: true, results: [row] };
test('only a scoped, qualified BM25 response passes', () => {
  assert.equal(assess({ httpStatus: 200, data, scope, queryChecksum }).deployedQualifiedProof, true);
  for (const patch of [{ qualified_only: false }, { qualified_workspace_revision: 'old' }, { lane: 'postgres_fts' },
    { results: [] }, { results: [{ ...row, source_revision: 'old' }] }, { results: [{ ...row, score: NaN }] },
    { query_checksum: 'other' }, { scorer_revision: 'fts' }, { read_only: false }, { results: [{ ...row, packet_key: '' }] },
    { results: [{ ...row, content_hash: 'bad' }] }, { results: [row, row] }, { results: [null] }]) {
    assert.equal(assess({ httpStatus: 200, data: { ...data, ...patch }, scope, queryChecksum }).deployedQualifiedProof, false);
  }
  assert.equal(assess({ httpStatus: 503, data, scope, queryChecksum }).deployedQualifiedProof, false);
});
