import test from 'node:test';
import assert from 'node:assert/strict';
import { pairedQueryBootstrapV1 } from './paired-query-bootstrap-v1.mjs';

test('paired constant differences and deterministic resampling', () => {
  const rows = [{ caseId: 'a', baseline: 0, challenger: 0.5 }, { caseId: 'b', baseline: 0.5, challenger: 1 }];
  const result = pairedQueryBootstrapV1(rows);
  assert.equal(result.meanDelta, 0.5);
  assert.deepEqual(result.interval95, [0.5, 0.5]);
  assert.deepEqual(result, pairedQueryBootstrapV1(rows));
});
test('reject duplicate, missing and nonfinite pairs', () => {
  const row = { caseId: 'a', baseline: 1, challenger: 0 };
  assert.throws(() => pairedQueryBootstrapV1([row, row]), /ROW_INVALID/);
  assert.throws(() => pairedQueryBootstrapV1([{ ...row, challenger: NaN }]), /ROW_INVALID/);
  assert.throws(() => pairedQueryBootstrapV1([]), /CONFIG_INVALID/);
});
