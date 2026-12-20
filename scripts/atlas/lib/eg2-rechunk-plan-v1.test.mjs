import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';

import { planReplacementChunksV1, replacementQdrantIdV1, planTokenWindowsV1 } from './eg2-rechunk-plan-v1.mjs';

const byLength = async (inputs) => inputs.map((s) => s.length);
test('token evaluation windows preserve UTF-8 coverage and count the document prefix', async () => {
  const sourceBytes = Buffer.from(('é😀漢字 abc\r\n').repeat(40));
  for (const overlapTokens of [0, 3, 6]) {
    const options = { sourceBytes, sourceRef: 'a.ts', countTokens: byLength, maxTokens: 40, overlapTokens };
    const windows = await planTokenWindowsV1(options);
    assert.deepEqual(windows, await planTokenWindowsV1(options));
    assert.equal(windows[0].byteStart, 0);
    assert.equal(windows.at(-1).byteEnd, sourceBytes.length);
    for (const [i, w] of windows.entries()) {
      assert.equal(sourceBytes.subarray(w.byteStart, w.byteEnd).toString('utf8'), w.text);
      assert.equal(w.tokenCount, `title: a.ts | text: ${w.text.trim()}`.length);
      assert.ok(w.tokenCount <= 40);
      if (i) assert.ok(w.byteStart <= windows[i - 1].byteEnd && w.byteStart > windows[i - 1].byteStart);
    }
  }
});
test('token evaluation windows reject invalid budgets, bytes and tokenizer responses', async () => {
  const options = { sourceBytes: Buffer.from('abc'), sourceRef: 'a', countTokens: byLength, maxTokens: 40 };
  await assert.rejects(planTokenWindowsV1({ ...options, overlapTokens: 40 }), /BUDGET_INVALID/);
  await assert.rejects(planTokenWindowsV1({ ...options, sourceBytes: Buffer.from([255]) }), /NOT_UTF8/);
  await assert.rejects(planTokenWindowsV1({ ...options, countTokens: async () => [] }), /COUNT_INVALID/);
  await assert.rejects(planTokenWindowsV1({ ...options, maxTokens: 1 }), /CANNOT_FIT/);
});
const plan = (source, options = {}) =>
  planReplacementChunksV1({
    sourceBytes: Buffer.from(source, 'utf8'),
    sourceRef: 'a.md',
    countTokens: byLength,
    maxTokens: 10_000,
    ...options,
  });

test('rejects invalid window and token budgets before invoking the tokenizer', async () => {
  for (const options of [{ size: 0 }, { overlap: -1 }, { size: 10, overlap: 10 }, { maxTokens: NaN }]) {
    await assert.rejects(plan('source', { ...options, countTokens: () => { throw Error('unexpected'); } }), /RECHUNK_BUDGET_INVALID/);
  }
});

test('byte offsets remain exact across many multibyte window boundaries', async () => {
  const source = 'é😀漢字\r\n'.repeat(300);
  const bytes = Buffer.from(source);
  const { chunks } = await plan(source, { size: 23, overlap: 7 });
  assert.ok(chunks.length > 20);
  for (const chunk of chunks) assert.equal(bytes.subarray(chunk.span.startByte, chunk.span.endByte).toString('utf8'), chunk.content);
});

test('every chunk is the exact byte slice it claims, including CRLF, BOM and astral characters', async () => {
  const source = '\ufeff# Title\r\n' + 'line with 😀 and é\r\n'.repeat(120);
  const bytes = Buffer.from(source, 'utf8');
  const { chunks } = await plan(source);
  assert.ok(chunks.length > 1);
  for (const c of chunks) {
    assert.equal(bytes.subarray(c.span.startByte, c.span.endByte).toString('utf8'), c.content);
    assert.equal(c.span.method, 'EXACT_PRODUCER_BYTE_RANGE');
  }
  assert.equal(chunks[0].span.startByte, 0);
  assert.equal(chunks.at(-1).span.endByte, bytes.length);
});

test('JSON is sliced from source text, never re-serialized', async () => {
  const source = JSON.stringify(Array.from({ length: 80 }, (_, i) => ({ id: i })), null, 2);
  const { chunks } = await plan(source);
  for (const c of chunks) assert.ok(source.includes(c.content));
  assert.ok(!chunks.some((c) => c.content.includes('items[')));
});

test('over-limit windows are split until they fit, without dropping source text', async () => {
  const source = 'x'.repeat(700);
  const { chunks } = await plan(source, { maxTokens: 120 });
  assert.ok(chunks.every((c) => c.tokenCount <= 120));
  assert.equal(chunks.map((c) => c.content).join(''), source);
});

test('a window that can never fit fails closed instead of truncating', async () => {
  await assert.rejects(plan('abc', { maxTokens: 5 }), /RECHUNK_WINDOW_CANNOT_FIT/);
});

test('invalid UTF-8 is rejected', async () => {
  await assert.rejects(
    planReplacementChunksV1({ sourceBytes: Buffer.from([0xff, 0xfe, 0xfd]), sourceRef: 'a', countTokens: byLength }),
    /RECHUNK_SOURCE_NOT_UTF8/
  );
});

test('a short token-count response is rejected', async () => {
  await assert.rejects(plan('hello world', { countTokens: async () => [] }), /RECHUNK_TOKEN_COUNT_RESPONSE_INVALID/);
});

test('identity is deterministic, and changes with revision and span', async () => {
  const base = { sourceRef: 'a.md', sourceRevision: 'sha256:aa', startByte: 0, endByte: 10 };
  const id = replacementQdrantIdV1(base);
  assert.equal(replacementQdrantIdV1({ ...base }), id);
  assert.notEqual(replacementQdrantIdV1({ ...base, sourceRevision: 'sha256:bb' }), id);
  assert.notEqual(replacementQdrantIdV1({ ...base, endByte: 11 }), id);
  assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
});

test('identity does not collide with the legacy path:index id', () => {
  const legacy = createHash('sha256').update('fullrepo:a.md:0').digest('hex');
  const id = replacementQdrantIdV1({ sourceRef: 'a.md', sourceRevision: 'sha256:aa', startByte: 0, endByte: 10 });
  assert.notEqual(id.replace(/-/g, ''), legacy.slice(0, 32));
});
