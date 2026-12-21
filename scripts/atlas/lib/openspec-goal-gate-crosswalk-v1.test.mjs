import test from 'node:test';
import assert from 'node:assert/strict';
import { crosswalkGoalGatesV1 as crosswalk } from './openspec-goal-gate-crosswalk-v1.mjs';
const board = { schema: 'atlas.openspec.workboard.v1', taskInventory: [
  { taskKey: 'a', text: '**FC-05 — work', state: 'OPEN' },
  { taskKey: 'b', text: 'FC-050 unrelated', state: 'OPEN' },
  { taskKey: 'c', text: '10.6.11a partial', state: 'OPEN' },
  { taskKey: 'd', text: '**ACE3-07** (partial)', state: 'OPEN' },
] };
const program = { schema: 'atlas.openspec-achievable-implementation-program.v1', workPackages: [{ id: 'p', taskKeys: ['a'] }] };
test('exact code navigation preserves separate execution and package evidence', () => {
  const rows = crosswalk(board, program, ['FC-05', '10.6.11', '10.6.11a', 'MISSING', 'ACE3-07']);
  assert.equal(rows[0].matches.length, 1);
  assert.equal(rows[0].matches[0].packageId, 'p');
  assert.equal(rows[0].matches[0].executionProven, false);
  assert.equal(rows[1].matches.length, 0);
  assert.equal(rows[2].matches.length, 1);
  assert.equal(rows[3].disposition, 'NO_EXACT_CODE_MATCH');
  assert.equal(rows[4].matches.length, 1);
});
test('rejects duplicate package membership', () => {
  assert.throws(() => crosswalk(board, { ...program, workPackages: [...program.workPackages, { id: 'q', taskKeys: ['a'] }] }, ['FC-05']), /DUPLICATE_PACKAGE/);
});
