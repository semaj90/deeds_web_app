import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertEg2WorkerBatchVectorsV1 } from './embedding-input-guard-v1.mjs';

const unit = (hot) => Array.from({ length: 768 }, (_, i) => (i === hot ? 1 : 0));
const meta = (shas, truncated = shas.map(() => false)) => ({ inputSha256s: shas, truncated });

test('accepts distinct unit vectors, and identical vectors for identical or truncated inputs', () => {
  assertEg2WorkerBatchVectorsV1([unit(0), unit(1)], meta(['a', 'b']));
  assertEg2WorkerBatchVectorsV1([unit(0), unit(0)], meta(['a', 'a']));
  assertEg2WorkerBatchVectorsV1([unit(0), unit(0)], meta(['a', 'b'], [true, true]));
});

test('refuses non-unit, zero, short, miscounted and placeholder vectors', () => {
  assert.throws(() => assertEg2WorkerBatchVectorsV1([Array(768).fill(0.5)], meta(['a'])), /NOT_UNIT_NORM/);
  assert.throws(() => assertEg2WorkerBatchVectorsV1([Array(768).fill(0)], meta(['a'])), /INVALID_EMBEDDING/);
  assert.throws(() => assertEg2WorkerBatchVectorsV1([[1]], meta(['a'])), /INVALID_EMBEDDING/);
  assert.throws(() => assertEg2WorkerBatchVectorsV1([unit(0)], meta(['a', 'b'])), /SHAPE_MISMATCH/);
  assert.throws(() => assertEg2WorkerBatchVectorsV1([unit(0), unit(0)], meta(['a', 'b'])), /IDENTICAL_VECTORS/);
});
