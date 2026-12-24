import assert from 'node:assert/strict';
import test from 'node:test';
import { closeFailedGraphifyExecutionV1 as close, SNAPSHOT_NATIVE_OPEN_SCHEMA_V1 } from './graphify-execution-failure-closer-v1.mjs';

const REVISION = `sha256:${'a'.repeat(64)}`;

function setup(receipt, overrides = {}) {
  const calls = [];
  const state = { receipt };
  const input = {
    openAttempted: true,
    previousExecutionId: 'old',
    workspaceRevision: REVISION,
    terminalAuthorized: true,
    readReceipt: () => state.receipt,
    runComplete: (env) => {
      calls.push(env);
      state.receipt = { ...state.receipt, status: 'SNAPSHOT_NATIVE_EXECUTION_FAILED' };
    },
    ...overrides,
  };
  return { calls, result: close(input) };
}
const opened = { schema: SNAPSHOT_NATIVE_OPEN_SCHEMA_V1, status: 'SNAPSHOT_NATIVE_EXECUTION_OPENED', executionId: 'new', workspaceRevision: REVISION };

test('closes this run as FAILED with an error code', () => {
  const { calls, result } = setup(opened);
  assert.equal(result.outcome, 'CLOSED_FAILED');
  assert.deepEqual(calls, [{
    ATLAS_GRAPHIFY_SNAPSHOT_TERMINAL_STATUS: 'FAILED',
    ATLAS_GRAPHIFY_SNAPSHOT_TERMINAL_ERROR_CODE: 'GRAPHIFY_DAILY_CHAIN_FAILED',
  }]);
});

for (const [name, receipt, overrides, outcome, reason] of [
  ['nothing when no open was attempted', opened, { openAttempted: false }, 'NOT_OPENED', null],
  ['a run that already completed', { ...opened, status: 'SNAPSHOT_NATIVE_EXECUTION_COMPLETED' }, {}, 'ALREADY_TERMINAL', 'SNAPSHOT_NATIVE_EXECUTION_COMPLETED'],
  ['a receipt left by an earlier run', { ...opened, executionId: 'old' }, {}, 'FLAGGED_MAY_BE_RUNNING', 'RECEIPT_NOT_FROM_THIS_RUN'],
  ['a receipt for another workspace revision', { ...opened, workspaceRevision: 'sha256:other' }, {}, 'FLAGGED_MAY_BE_RUNNING', 'RECEIPT_NOT_FROM_THIS_RUN'],
  ['a missing receipt', null, {}, 'FLAGGED_MAY_BE_RUNNING', 'LIFECYCLE_RECEIPT_MISSING'],
  ['a legacy run, which the completion script would mark COMPLETED', { schema: 'atlas.graphify-daily-lifecycle.v1', status: 'RUNNING', runId: 'r' }, {}, 'FLAGGED_MAY_BE_RUNNING', 'LEGACY_RUN_HAS_NO_FAILED_CLOSE'],
  ['a run without operator authorization', opened, { terminalAuthorized: false }, 'FLAGGED_MAY_BE_RUNNING', 'TERMINAL_AUTHORIZATION_ABSENT'],
]) {
  test(`does not call the completion script for ${name}`, () => {
    const { calls, result } = setup(receipt, overrides);
    assert.equal(result.outcome, outcome);
    assert.equal(result.reason, reason);
    assert.equal(calls.length, 0);
  });
}

test('flags instead of throwing when the close fails or is not confirmed', () => {
  assert.equal(setup(opened, { runComplete: () => { throw new Error('db down'); } }).result.reason, 'CLOSE_ERROR:db down');
  assert.equal(setup(opened, { runComplete: () => {} }).result.reason, 'FAILED_CLOSE_NOT_CONFIRMED');
});
