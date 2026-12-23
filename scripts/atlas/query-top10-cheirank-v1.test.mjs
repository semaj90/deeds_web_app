import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fuseRankingsV1 } from './query-top10-cheirank-v1.mjs';

test('equal CheiRank values share a rank, so the text score decides', () => {
  const out = fuseRankingsV1([
    { path: 'a', lexical: 1, cheirank: 0.96 },
    { path: 'z', lexical: 2, cheirank: 0.96 },
  ]);
  assert.deepEqual(out.map((r) => [r.path, r.cheirankRank]), [['z', 1], ['a', 1]]);
});

test('a missing CheiRank stays null and adds nothing to the score', () => {
  const [r] = fuseRankingsV1([{ path: 'a', lexical: 1, cheirank: null }]);
  assert.equal(r.cheirank, null);
  assert.equal(r.cheirankRank, null);
  assert.equal(r.score, 1 / 61);
});

test('a high CheiRank lifts a file above a slightly better text match', () => {
  const out = fuseRankingsV1([
    { path: 'text', lexical: 3, cheirank: null },
    { path: 'hub', lexical: 2, cheirank: 9 },
  ]);
  assert.equal(out[0].path, 'hub');
});
