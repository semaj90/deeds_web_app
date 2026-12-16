import test from 'node:test';
import assert from 'node:assert/strict';
import { bindSvelteScriptSpanV1, verifySvelteOccurrenceByteSpanV1 } from './svelte-source-coordinate-v1.mjs';

test('maps script UTF-16 offsets to original UTF-8 bytes across CRLF and emoji', () => {
  const source = '<!-- 😀 -->\r\n<script module>\r\nfunction café() {}\r\n</script>';
  const start = source.indexOf('>\r\n', source.indexOf('<script')) + 1;
  const end = source.indexOf('</script>');
  const name = 'function café() {}';
  const index = source.slice(start, end).indexOf(name);
  const span = bindSvelteScriptSpanV1(source, start, end, { start: { index }, end: { index: index + name.length } }, name);
  assert.equal(Buffer.from(source).subarray(span.startByte, span.endByte).toString(), name);
  assert.notEqual(span.startByte, span.start.index);
});

test('rejects mismatched parser text and split surrogate pairs', () => {
  assert.throws(() => bindSvelteScriptSpanV1('A😀B', 0, 4,
    { start: { index: 1 }, end: { index: 2 } }), /COORDINATE_INVALID/);
  assert.throws(() => bindSvelteScriptSpanV1('abc', 0, 3,
    { start: { index: 0 }, end: { index: 3 } }, 'abd'), /BYTE_MISMATCH/);
});

test('verifies UTF-8 byte offsets separately from UTF-16 indices', () => {
  const source = '<!-- 😀 -->\r\n<script>const café = 1;</script>';
  const startIndex = source.indexOf('const café');
  const endIndex = source.indexOf(';', startIndex) + 1;
  const sourceBytes = Buffer.from(source, 'utf8');
  const range = bindSvelteScriptSpanV1(source, 0, source.length,
    { start: { index: startIndex }, end: { index: endIndex } }, source.slice(startIndex, endIndex));
  assert.equal(verifySvelteOccurrenceByteSpanV1(sourceBytes, source, range).valid, true);
  assert.notEqual(range.start.index, range.startByte);
  assert.deepEqual(verifySvelteOccurrenceByteSpanV1(sourceBytes, source, {
    ...range, startByte: range.start.index,
  }), { valid: false, reason: 'UTF16_UTF8_OFFSET_MISMATCH' });
});
