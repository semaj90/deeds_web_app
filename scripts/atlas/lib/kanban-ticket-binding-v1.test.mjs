import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aliasesFromReconciliation, bindRetitledTickets, closureDrift, titleProvesTicket } from './kanban-ticket-binding-v1.mjs';
import { stableTitleHash } from './wfu-metadata.mjs';

const task = (stableKey, logicalTaskKey, state = 'DONE', basis = 'DECLARED_ID') =>
  ({ stableKey, logicalTaskKey, sourceCheckboxState: state, taskIdentity: { basis } });
const alias = (taskId, logicalTaskKey) => ({ taskId, logicalTaskKey });

test('a retitled task binds to its current id by declared id', () => {
  const { bound, skipped } = bindRetitledTickets([alias('c#old', 'c:ABC-01')], [task('c#new', 'c:ABC-01')]);
  assert.deepEqual(bound, [{ taskId: 'c#old', logicalTaskKey: 'c:ABC-01', currentTaskId: 'c#new', state: 'DONE' }]);
  assert.deepEqual(skipped, []);
});

test('a ticket whose id still exists is left alone', () => {
  assert.deepEqual(bindRetitledTickets([alias('c#new', 'c:ABC-01')], [task('c#new', 'c:ABC-01')]), { bound: [], skipped: [] });
});

test('uncertain matches are skipped with a reason', () => {
  const inventory = [task('c#n1', 'c:0.2'), task('c#n2', 'c:ABC-02', 'DONE', 'DECLARED_ID_SECTION_QUALIFIED'),
    task('c#n3', 'c:ABC-03'), task('c#n4', 'c:ABC-03')];
  const { bound, skipped } = bindRetitledTickets([alias('c#a', 'c:0.2'), alias('c#b', 'c:ABC-02'), alias('c#d', 'c:ABC-03'),
    alias('c#e', 'c:ABC-04'), alias('c#e', 'c:ABC-05')], inventory);
  assert.deepEqual(bound, []);
  assert.deepEqual(skipped.map((s) => s.reason), ['DECLARED_ID_IS_POSITIONAL', 'NO_UNIQUE_CURRENT_TASK', 'NO_UNIQUE_CURRENT_TASK', 'ALIASES_DISAGREE']);
});

test('reconciliation aliases come only from same-declared-id rows', () => {
  const rows = [
    { reason: 'RETITLED_SAME_DECLARED_ID', taskId: 'c#a', change: 'c', oldTitle: '**ABC-01 Title.** text' },
    { reason: 'RETITLED_SIMILAR_TITLE', taskId: 'c#b', change: 'c', oldTitle: 'ABC-02 x' },
  ];
  assert.deepEqual(aliasesFromReconciliation({ orphans: { rows } }), [alias('c#a', 'c:ABC-01')]);
});

test('two old tickets for one task close neither', () => {
  const { bound, skipped } = bindRetitledTickets([alias('c#a', 'c:ABC-01'), alias('c#b', 'c:ABC-01')], [task('c#new', 'c:ABC-01')]);
  assert.deepEqual(bound, []);
  assert.deepEqual(skipped.map((s) => s.reason), ['MULTIPLE_TICKETS_FOR_CURRENT_TASK', 'MULTIPLE_TICKETS_FOR_CURRENT_TASK']);
});

test('a stale or wrong report title does not prove a ticket', () => {
  const id = `c#${stableTitleHash('c', 'ABC-01 old title')}`;
  assert.equal(titleProvesTicket(id, 'ABC-01 old title'), true);
  assert.equal(titleProvesTicket(`${id}~2`, 'ABC-01 old title'), true);
  assert.equal(titleProvesTicket(id, 'ABC-01 another title'), false);
  assert.equal(titleProvesTicket(id, null), false);
});

test('approval is refused when a ticket or its task changed, or is no longer closable', () => {
  const row = { taskId: 'c#a', logicalTaskKey: 'c:ABC-01', currentTaskId: 'c#new', taskContentSha256: 's', status: 'pending', lane: 'todo', updatedAt: 't' };
  assert.deepEqual(closureDrift([row], [row, { ...row, taskId: 'c#extra' }]), []);
  assert.deepEqual(closureDrift([row], [{ ...row, updatedAt: 't2' }]), [{ taskId: 'c#a', field: 'updatedAt' }]);
  assert.deepEqual(closureDrift([row], [{ ...row, taskContentSha256: 'x' }]), [{ taskId: 'c#a', field: 'taskContentSha256' }]);
  assert.deepEqual(closureDrift([row], []), [{ taskId: 'c#a', field: 'NOT_CLOSABLE_NOW' }]);
});
