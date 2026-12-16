import { test } from 'node:test';
import assert from 'node:assert/strict';
import { selectNewestCacheableRowsV1, summaryCacheRejectReasonsV1 } from './bitfrost-summary-admission-v1.mjs';

const clean = 'Validates a Lucia session cookie and returns the signed-in user.';
const row = (key, at, summary) => ({ packet_key: key, created_at: at, output: { summary }, provenance: {} });

test('reasoning, channel tokens and empty text are rejected', () => {
  for (const text of [
    '<|channel>thought\nThinking Process:\n\n1. look at the file',
    "<|channel>thought\nHere's a thinking process to summarize this",
    'Thinking Process:\n\n1. The file validates sessions for the app.',
    "Here's a thinking process for summarizing the session handler.",
    '<think>I should summarize the session validator first',
  ]) assert.notDeepEqual(summaryCacheRejectReasonsV1(text), [], text);
  assert.deepEqual(summaryCacheRejectReasonsV1('   '), ['EMPTY_SUMMARY']);
  assert.deepEqual(summaryCacheRejectReasonsV1(undefined), ['EMPTY_SUMMARY']);
  assert.deepEqual(summaryCacheRejectReasonsV1(clean), []);
});

test('newest clean row wins regardless of input order', () => {
  const rows = [
    row('p1', '2026-07-01', `${clean} Old.`),
    row('p1', '2026-07-03', `${clean} New.`),
    row('p1', '2026-07-02', `${clean} Middle.`),
  ];
  for (const input of [rows, [...rows].reverse()]) {
    const out = selectNewestCacheableRowsV1(input);
    assert.equal(out.selected.length, 1);
    assert.match(out.selected[0].output.summary, /New\.$/);
    assert.equal(out.superseded, 2);
  }
});

test('a contaminated newer row does not shadow an older clean one', () => {
  const out = selectNewestCacheableRowsV1([
    row('p1', '2026-07-03', '<|channel>thought\nThinking Process:'),
    row('p1', '2026-07-01', clean),
    row('p2', '2026-07-01', ''),
  ]);
  assert.deepEqual(out.selected.map((r) => r.packet_key), ['p1']);
  assert.equal(out.selected[0].output.summary, clean);
  assert.equal(out.rejected.EMPTY_SUMMARY, 1);
});

test('unparseable JSON is rejected, not thrown', () => {
  const out = selectNewestCacheableRowsV1([{ packet_key: 'p', created_at: '2026-07-01', output: '{bad' }]);
  assert.equal(out.selected.length, 0);
  assert.equal(out.rejected.INVALID_JSON, 1);
});
