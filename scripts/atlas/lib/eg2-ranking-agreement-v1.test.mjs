import test from 'node:test';
import assert from 'node:assert/strict';
import { tieAwareRecallV1 } from './eg2-ranking-agreement-v1.mjs';

test('accepts alternate cutoff ties without replacing strict neighbors', () => {
  const oracle = [{id:'a',distance:0}, {id:'b',distance:1}, {id:'c',distance:1}];
  assert.equal(tieAwareRecallV1(oracle, ['a','c'], 2), 1);
  assert.equal(tieAwareRecallV1(oracle, ['b','c'], 2), 0.5);
});
test('rejects duplicate, unordered and nonfinite evidence', () => {
  assert.throws(() => tieAwareRecallV1([{id:'a',distance:1},{id:'b',distance:0}], ['a'], 1));
  assert.throws(() => tieAwareRecallV1([{id:'a',distance:NaN}], ['a'], 1));
  assert.throws(() => tieAwareRecallV1([{id:'a',distance:0}], ['a','a'], 1));
});
