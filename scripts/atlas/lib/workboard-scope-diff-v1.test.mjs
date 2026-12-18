import test from 'node:test';
import assert from 'node:assert/strict';
import { compareWorkboardScopeV1 } from './workboard-scope-diff-v1.mjs';

test('separates relocated source tasks from completion', () => {
  const before = { sourceFileHashes: { old: 'abc' }, taskInventory: [{ source: 'old', taskKey: 'a', blockHash: 'x', sourceCheckboxState: 'OPEN' }] };
  const after = { sourceFileHashes: { next: 'abc' }, taskInventory: [{ source: 'next', taskKey: 'b', blockHash: 'x', sourceCheckboxState: 'OPEN' }] };
  const result = compareWorkboardScopeV1(before, after);
  assert.equal(result.before.removedSourceTasks.total, 1);
  assert.deepEqual(result.identicalContentRelocations, [{ from: 'old', to: 'next', sha256: 'abc' }]);
  assert.equal(result.completionInferredFromCountDelta, false);
});
test('rejects duplicate task identity', () => {
  const task = { source: 'a', taskKey: 'x', blockHash: 'x' };
  const board = { sourceFileHashes: { a: 'x' }, taskInventory: [task, task] };
  assert.throws(() => compareWorkboardScopeV1(board, board), /DUPLICATE/);
});

test('explicit relocations distinguish exact, changed and ambiguous task blocks', () => {
  const rows = (source, blocks) => blocks.map(([blockHash, sourceCheckboxState], i) =>
    ({ source, taskKey: source + i, blockHash, sourceCheckboxState }));
  const before = { sourceFileHashes: { old: 'a' }, taskInventory: rows('old',
    [['one', 'OPEN'], ['two', 'OPEN'], ['three', 'DONE'], ['three', 'DONE']]) };
  const after = { sourceFileHashes: { next: 'b' }, taskInventory: rows('next',
    [['one', 'OPEN'], ['two', 'DONE'], ['three', 'DONE']]) };
  const result = compareWorkboardScopeV1(before, after, { relocationPaths: { old: 'next' } });
  assert.deepEqual(result.relocationReadback, [{ from: 'old', to: 'next', sameFileBytes: false,
    oldTasks: 4, newTasks: 3, exact: 1, ambiguous: 2, unresolved: 1 }]);
  assert.equal(result.completionInferredFromCountDelta, false);
  assert.throws(() => compareWorkboardScopeV1(before, after, { relocationPaths: { old: 'missing' } }), /SOURCE_MISSING/);
});
