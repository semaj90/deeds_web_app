import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readOpenSpecTaskBlockV1 } from './openspec-task-source-block-v1.mjs';

test('preserves nested UTF-8 blocks and CRLF without consuming the next task', () => {
  const bytes = Buffer.from('- [ ] café\r\n  - acceptance 🧪\r\n  ```ts\r\n  foo()\r\n  ```\r\n- [ ] next\r\n');
  const row = { line: 1, sourceSha256: 'sha256:' + createHash('sha256').update(bytes).digest('hex') };
  const result = readOpenSpecTaskBlockV1(bytes, row);
  assert.equal(result.status, 'SOURCE_BYTES_VERIFIED');
  assert.equal(result.endLine, 5);
  assert.equal(bytes.subarray(result.byteStart, result.byteEnd).toString(), result.text);
  assert.ok(result.text.includes('🧪'));
  assert.ok(!result.text.includes('next'));
  assert.equal(readOpenSpecTaskBlockV1(Buffer.from('changed'), row).status, 'SOURCE_REVISION_STALE');
});
