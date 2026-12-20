import test from 'node:test';
import assert from 'node:assert/strict';
import { measureDeclarationChunkRecallV1 } from './declaration-chunk-recall-v1.mjs';

test('partial and unrelated spans do not count as complete declarations', () => {
  const targets = [{ query: 'f', sourceRef: 'a', start: 10, end: 30 }];
  const top = [{ sourceRef: 'b', start: 0, end: 40 }, { sourceRef: 'a', start: 10, end: 20 }, { sourceRef: 'a', start: 8, end: 32 }];
  const r = measureDeclarationChunkRecallV1(targets, [{ query: 'f', top }]);
  assert.equal(r.completeRecall, 1); assert.equal(r.completeMrr, 1 / 3); assert.equal(r.rows[0].firstOverlapRank, 2);
  assert.equal(measureDeclarationChunkRecallV1(targets, [{ query: 'f', top }], 2).completeRecall, 0);
});
test('rejects query misalignment and invalid spans', () => {
  assert.throws(() => measureDeclarationChunkRecallV1([{ query: 'f', sourceRef: 'a', start: 1, end: 2 }], [{ query: 'g', top: [] }]));
  assert.equal(measureDeclarationChunkRecallV1([], []).completeRecall, null);
});
