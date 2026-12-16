import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluateAdmissionOverrideV1 as evaluate } from './canonical-projection-admission-override-v1.mjs';

const token = 'OPERATOR_OVERRIDE_NOT_SAFE_TO_PROJECT:2026-12-15';
const onDay = new Date('2026-12-15T21:00:00Z');

test('unset or empty stays closed', () => {
  assert.deepEqual(evaluate(undefined, onDay), { active: false, reason: 'NOT_SET' });
  assert.deepEqual(evaluate('', onDay), { active: false, reason: 'NOT_SET' });
});

test('anything but the exact token stays closed', () => {
  for (const value of ['1', 'true', 'OPERATOR_OVERRIDE_NOT_SAFE_TO_PROJECT', `${token} `, 'OPERATOR_OVERRIDE_NOT_SAFE_TO_PROJECT:2026-12-16']) {
    assert.deepEqual(evaluate(value, onDay), { active: false, reason: 'TOKEN_MISMATCH' }, value);
  }
});

test('the exact token expires outside the approved UTC date', () => {
  assert.deepEqual(evaluate(token, new Date('2026-12-16T00:00:00Z')), { active: false, reason: 'EXPIRED' });
  assert.deepEqual(evaluate(token, new Date('2026-12-14T23:59:59Z')), { active: false, reason: 'EXPIRED' });
});

test('the exact token on the approved date opens the gate', () => {
  assert.deepEqual(evaluate(token, onDay), { active: true, reason: 'OPERATOR_APPROVED' });
});

import { canReuseAdmissionReportV1 as reuse } from './canonical-projection-admission-override-v1.mjs';

test('an audit report is reused only when it is from this run and fresh', () => {
  const base = { reuseAfter: '1000000', reportMtimeMs: 1_005_000, nowMs: 1_010_000 };
  assert.equal(reuse(base), true);
  assert.equal(reuse({ ...base, reuseAfter: undefined }), false);
  assert.equal(reuse({ ...base, reuseAfter: 'junk' }), false);
  assert.equal(reuse({ ...base, reportMtimeMs: null }), false);
  assert.equal(reuse({ ...base, reportMtimeMs: 999_999 }), false);
  assert.equal(reuse({ ...base, nowMs: 1_005_000 + 5 * 60 * 1000 + 1 }), false);
});
