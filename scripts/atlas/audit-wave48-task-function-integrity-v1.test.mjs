import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { inspectTs, classifyCandidate, matchesOpenTask } from './audit-wave48-task-function-integrity-v1.mjs';

test('UTF-8 declaration spans include BOM and distinguish fields from functions', () => {
  const bytes = Buffer.from('\ufeff// café\ninterface Schema { count: number }\nfunction caféFn() { return 1 }');
  const parsed = inspectTs(bytes, 'example.ts');
  const fn = parsed.declarations.find(d => d.name === 'caféFn');
  assert.equal(bytes.subarray(fn.byteStart, fn.byteEnd).toString(), 'function caféFn() { return 1 }');
  const row = { symbolName: 'count', registrySourceRevision: parsed.sourceRevision };
  assert.equal(classifyCandidate(row, parsed, true, true), 'SYMBOL_KIND_MISMATCH');
  assert.equal(classifyCandidate({ ...row, symbolName: 'caféFn' }, parsed, true, true), 'SOURCE_BOUND_PROPOSAL');
  assert.equal(classifyCandidate({ ...row, symbolName: 'caféFn', registrySourceRevision: 'old' }, parsed, true, true), 'SOURCE_REVISION_MISMATCH');
});

test('task identity and open status must both match', () => {
  const row = { taskRef: 'openspec/changes/demo/tasks.md', taskText: '1.1 Example' };
  row.taskKey = createHash('sha256').update(`${row.taskRef}\n${row.taskText}`).digest('hex');
  assert.equal(matchesOpenTask(row, '- [ ] 1.1 Example'), true);
  assert.equal(matchesOpenTask(row, '- [x] 1.1 Example'), false);
  assert.equal(matchesOpenTask({ ...row, taskKey: 'wrong' }, '- [ ] 1.1 Example'), false);
});
