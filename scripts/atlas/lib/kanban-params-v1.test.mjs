import { test } from 'node:test';
import assert from 'node:assert/strict';
import { declaredParamRows } from './kanban-params-v1.mjs';

const task = (stableKey, params) => ({ stableKey, declared: params === undefined ? null : { params } });

test('tasks without parameters are left out, so nothing is cleared', () => {
  assert.deepEqual(declaredParamRows([task('a'), task('b', {}), task('c', { x: '1' })]).rows, [{ task_id: 'c', params: { x: '1' } }]);
});

test('identical duplicate declarations collapse to one row', () => {
  assert.equal(declaredParamRows([task('a', { x: '1', y: '2' }), task('a', { y: '2', x: '1' })]).rows.length, 1);
});

test('a task with a bad entry is rejected whole', () => {
  const bad = { stableKey: 'a', declared: { params: { x: '1' }, warnings: ['PARAM_INVALID:y'] } };
  assert.deepEqual(declaredParamRows([bad]), { rows: [], invalid: [{ task_id: 'a', warnings: ['PARAM_INVALID:y'] }] });
});

test('conflicting duplicate declarations are refused', () => {
  assert.throws(() => declaredParamRows([task('a', { x: '1' }), task('a', { x: '2' })]), /CONFLICTING_DECLARATIONS:a$/);
});
