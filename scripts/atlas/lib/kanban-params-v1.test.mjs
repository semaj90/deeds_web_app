import assert from 'node:assert/strict';
import test from 'node:test';
import {
  declaredParamRows,
  KPARAM_TYPED_SCHEMA_VERSION_V1,
  parseStrictBooleanParamV1,
  resolveTypedKanbanParamsV1,
} from './kanban-params-v1.mjs';

test('declaredParamRows wires KPARAM-03 resolver and rejects unknown params into invalid', () => {
  const res = declaredParamRows([
    { stableKey: 'docpipe-01', declared: { params: { site: 'oaklib', maxPages: '500' }, warnings: [] } },
    { stableKey: 'bad-task', declared: { params: { site: 'oaklib', allowWrite: 'true' }, warnings: [] } },
  ]);
  assert.equal(res.rows.length, 1);
  assert.equal(res.rows[0].task_id, 'docpipe-01');
  assert.deepEqual(res.rows[0].params, { site: 'oaklib', maxPages: '500' });
  assert.deepEqual(res.rows[0].resolvedParams, { maxPages: 500, site: 'oaklib' });
  assert.match(res.rows[0].resolvedSha256, /^sha256:[0-9a-f]{64}$/);
  assert.equal(res.invalid.length, 1);
  assert.equal(res.invalid[0].task_id, 'bad-task');
  assert.match(res.invalid[0].warnings[0], /KPARAM_UNKNOWN_KEY:allowWrite/);
});

test('KPARAM-03 resolves DOCPIPE-01 declared params deterministically and preserves raw strings', () => {
  const r1 = resolveTypedKanbanParamsV1({ site: 'oaklib', maxPages: '500' });
  const r2 = resolveTypedKanbanParamsV1({ maxPages: '500', site: 'oaklib' });
  assert.equal(r1.schemaVersion, KPARAM_TYPED_SCHEMA_VERSION_V1);
  assert.deepEqual(r1.raw, { site: 'oaklib', maxPages: '500' });
  assert.deepEqual(r1.resolved, { maxPages: 500, site: 'oaklib' });
  assert.equal(r1.resolvedSha256, r2.resolvedSha256);
  assert.equal(r1.grantsWritePermission, false);
  assert.equal(r1.grantsGpuPermission, false);
});

test('KPARAM-03 rejects unknown keys, non-string raw values, and z.coerce.boolean traps', () => {
  assert.throws(() => resolveTypedKanbanParamsV1({ site: 'oaklib', allowWrite: 'true' }), /KPARAM_UNKNOWN_KEY:allowWrite/);
  assert.throws(() => resolveTypedKanbanParamsV1({ maxPages: 500 }), /KPARAM_RAW_VALUE_MUST_BE_STRING:maxPages/);
  assert.throws(() => resolveTypedKanbanParamsV1({ maxPages: '0' }), /KPARAM_INVALID_VALUE:maxPages/);
  assert.equal(parseStrictBooleanParamV1('false'), false);
  assert.equal(parseStrictBooleanParamV1('true'), true);
  assert.throws(() => parseStrictBooleanParamV1('0'), /KPARAM_INVALID_BOOLEAN/);
  assert.throws(() => parseStrictBooleanParamV1('yes'), /KPARAM_INVALID_BOOLEAN/);
});
