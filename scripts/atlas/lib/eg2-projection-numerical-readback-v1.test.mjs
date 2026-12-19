import test from 'node:test';
import assert from 'node:assert/strict';
import { compareEg2ProjectionReadbackV1 as compare } from './eg2-projection-numerical-readback-v1.mjs';

test('distinguishes exact FP32 bytes from cosine similarity and scale', () => {
  const exact = compare([1, 2], [1, 2]);
  assert.equal(exact.exactFloat32Match, true);
  assert.equal(exact.rmsError, 0);
  const scaled = compare([1, 2], [2, 4]);
  assert.ok(Math.abs(scaled.cosine - 1) < 1e-12);
  assert.equal(scaled.exactFloat32Match, false);
  assert.ok(scaled.rmsError > 0);
  assert.equal(scaled.maxAbsError, 2);
});

test('rejects malformed, zero and overflowing vectors', () => {
  for (const [a, b] of [[[], []], [[1], [1, 2]], [[NaN], [1]], [[1e100], [1]], [[0], [1]]])
    assert.throws(() => compare(a, b), /PROJECTION_READBACK_/);
});
