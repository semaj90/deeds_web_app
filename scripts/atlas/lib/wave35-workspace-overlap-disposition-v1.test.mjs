import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyWorkspaceOverlapV1 as classify } from './wave35-workspace-overlap-disposition-v1.mjs';

test('missing bytes and drift take precedence over chunk matches', () => {
  assert.equal(classify({ sourceBytesPresent: false, sourceRevisionMatches: true, chunkCount: 1, verifiedSpanCount: 1 }), 'SOURCE_BYTES_MISSING');
  assert.equal(classify({ sourceBytesPresent: true, sourceRevisionMatches: false, chunkCount: 1, verifiedSpanCount: 1 }), 'SOURCE_DRIFTED');
});
test('source identity alone cannot establish chunk lineage', () => {
  const base = { sourceBytesPresent: true, sourceRevisionMatches: true };
  assert.equal(classify({ ...base, chunkCount: 0, verifiedSpanCount: 0 }), 'CANONICAL_REBUILD_REQUIRED');
  assert.equal(classify({ ...base, chunkCount: 2, verifiedSpanCount: 1 }), 'CHUNK_SPAN_UNVERIFIED');
  assert.equal(classify({ ...base, chunkCount: 2, verifiedSpanCount: 2 }), 'HISTORICAL_SOURCE_BOUND');
});
test('impossible counts fail closed', () => {
  assert.throws(() => classify({ chunkCount: 1, verifiedSpanCount: 2 }), /INVALID_CHUNK_COUNTS/);
});
