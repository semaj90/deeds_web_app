import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { proposeSymbolRechunkV1 } from './symbol-rechunk-proposal-v1.mjs';

const sha = b => `sha256:${createHash('sha256').update(b).digest('hex')}`;
const sourceBytes = Buffer.from('xλhello!');
const input = { sourceBytes, sourceRef: 'a.ts', sourceRevision: sha(sourceBytes), symbolVersionId: 'symbol:1',
  symbolSpan: { space: 'raw', startByte: 1, endByte: 8 }, symbolSpanDigest: sha(sourceBytes.subarray(1, 8)) };
test('proposes exact UTF-8 bytes without admission and is deterministic', () => {
  const p = proposeSymbolRechunkV1(input);
  assert.equal(p.byteLength, 7);
  assert.equal(p.sourceCoverage, 1);
  assert.equal(p.readbackVerified, true);
  assert.equal(p.workspaceAdmitted, false);
  assert.deepEqual(p, proposeSymbolRechunkV1(input));
});
test('rejects stale source, wrong digest, invalid bounds and split UTF-8', () => {
  assert.throws(() => proposeSymbolRechunkV1({ ...input, sourceRevision: sha('other') }), /SCOPE_INVALID/);
  assert.throws(() => proposeSymbolRechunkV1({ ...input, symbolSpanDigest: sha('other') }), /DIGEST_MISMATCH/);
  assert.throws(() => proposeSymbolRechunkV1({ ...input, symbolSpan: { space: 'raw', startByte: 0, endByte: 99 } }), /SPAN_INVALID/);
  assert.throws(() => proposeSymbolRechunkV1({ ...input, symbolSpan: { space: 'raw', startByte: 2, endByte: 8 }, symbolSpanDigest: sha(sourceBytes.subarray(2, 8)) }), /SOURCE_REJECTED/);
});
