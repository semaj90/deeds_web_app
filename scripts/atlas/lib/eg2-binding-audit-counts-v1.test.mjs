import test from 'node:test';
import assert from 'node:assert/strict';
import { bindingCountsByChunkFromLeftJoinV1 } from './eg2-binding-audit-counts-v1.mjs';

test('left-join placeholder row is counted as zero source bindings', () => {
  const counts = bindingCountsByChunkFromLeftJoinV1([
    { id: 'missing-binding', canonical_source_ref: null, binding_row_count: '0' },
  ]);
  assert.equal(counts.get('missing-binding'), 0);
});

test('window count preserves duplicate binding count across joined rows', () => {
  const counts = bindingCountsByChunkFromLeftJoinV1([
    { id: 'duplicate-binding', canonical_source_ref: 'src/a.ts', binding_row_count: '2' },
    { id: 'duplicate-binding', canonical_source_ref: 'src/a.ts', binding_row_count: '2' },
  ]);
  assert.equal(counts.get('duplicate-binding'), 2);
});

test('invalid left-join counts fail closed', () => {
  assert.throws(() => bindingCountsByChunkFromLeftJoinV1([{ id: 'bad', binding_row_count: null }]),
    /BINDING_AUDIT_COUNT_INVALID/);
});
