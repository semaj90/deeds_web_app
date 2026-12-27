import test from 'node:test';
import assert from 'node:assert/strict';
import { extractRawJsonChunkSpansV1 } from './raw-json-chunk-spans-v1.mjs';

test('object members are exact UTF-8 byte slices with nested/escaped JSON preserved', () => {
  const source = Buffer.from('{\n  "naïve": {"quote":"\\\"}","items":[1,2]},\n  "tail": true\n}', 'utf8');
  const chunks = extractRawJsonChunkSpansV1(source);
  assert.deepEqual(chunks.map((chunk) => chunk.key_path), ['.naïve', '.tail']);
  for (const chunk of chunks) {
    assert.equal(source.subarray(chunk.sourceByteStart, chunk.sourceByteEnd).toString('utf8'), chunk.text);
    assert.equal(chunk.chunk_source, 'RAW_JSON_SOURCE_SLICE');
  }
  assert.equal(chunks[0].text, '"naïve": {"quote":"\\\"}","items":[1,2]}');
});

test('array items are grouped without dropping original separators or byte offsets', () => {
  const source = Buffer.from('[ {"x":1},\n  "β", true, [4,5], 9 ]', 'utf8');
  const chunks = extractRawJsonChunkSpansV1(source, { groupSize: 2 });
  assert.deepEqual(chunks.map((chunk) => chunk.key_path), ['[0..1]', '[2..3]', '[4..4]']);
  for (const chunk of chunks) {
    assert.equal(source.subarray(chunk.sourceByteStart, chunk.sourceByteEnd).toString('utf8'), chunk.text);
  }
  assert.equal(chunks[0].text, '{"x":1},\n  "β"');
});

test('bounds object chunks and rejects malformed container structure', () => {
  const chunks = extractRawJsonChunkSpansV1(Buffer.from('{"a":1,"b":2,"c":3}'), { maxChunks: 2 });
  assert.deepEqual(chunks.map((chunk) => chunk.key_path), ['.a', '.b']);
  assert.throws(() => extractRawJsonChunkSpansV1(Buffer.from('{"a":[1,2}')), /JSON_CONTAINER_MISMATCH|JSON_CONTAINER_UNTERMINATED/);
  assert.throws(() => extractRawJsonChunkSpansV1(Buffer.from('{}'), { groupSize: 0 }), /JSON_GROUP_SIZE_INVALID/);
});

test('splits oversized JSON members only at UTF-8 code point boundaries', () => {
  const source = Buffer.from(JSON.stringify({ text: 'é'.repeat(8) }), 'utf8');
  const chunks = extractRawJsonChunkSpansV1(source, { maxChunkBytes: 7 });
  assert.ok(chunks.length > 1);
  for (const chunk of chunks) {
    const raw = source.subarray(chunk.sourceByteStart, chunk.sourceByteEnd);
    assert.equal(raw.toString('utf8'), chunk.text);
    assert.ok(raw.length <= 7);
  }
  assert.equal(Buffer.concat(chunks.map((chunk) => source.subarray(chunk.sourceByteStart, chunk.sourceByteEnd))).toString('utf8'), '"text":"éééééééé"');
});
