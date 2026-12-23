import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fuseRankingsV1, rerankAlignedPageV1 } from './query-top10-cheirank-v1.mjs';

test('page reranking uses computed EG2 scores and preserves missing scores', () => {
  const out = rerankAlignedPageV1([
    { sourceRef: 'a', rank: 1, alignment: { similarity: { state: 'UNAVAILABLE' } } },
    { sourceRef: 'b', rank: 2, alignment: { similarity: { state: 'COMPUTED', modelId:'eg2' }, symbols: [{ cosine: 0.9 }] } },
    { sourceRef: 'c', rank: 3, alignment: { similarity: { state: 'COMPUTED', modelId:'eg2' }, symbols: [{ cosine: null }] } }
  ]);
  assert.equal(out[0].sourceRef, 'b');
  assert.equal(out.find(r => r.sourceRef === 'a').eg2MaxCosine, null);
  assert.equal(out.find(r => r.sourceRef === 'c').eg2Rank, null);
  assert.ok(out.every(r => r.rankingState === 'PROPOSAL_ONLY'));
  assert.throws(() => rerankAlignedPageV1([{sourceRef:'a'}, {sourceRef:'a'}]), /DUPLICATE_SOURCE/);
});

test('equal EG2 scores share a rank and invalid values have no vote', () => {
  const out = rerankAlignedPageV1([0,1,2].map((i) => ({sourceRef:String(i), rank:i+1,
    alignment:{similarity:{state:'COMPUTED',modelId:'eg2'}, symbols:[{cosine:i === 2 ? NaN : 0}]}})));
  assert.deepEqual(out.map(r => r.eg2Rank), [1,1,null]);
});

test('mixed or unidentified embedding models cannot vote together', () => {
  const row = (sourceRef, modelId) => ({sourceRef, alignment:{similarity:{state:'COMPUTED',modelId},symbols:[{cosine:0.5}]}});
  assert.throws(() => rerankAlignedPageV1([row('a','one'),row('b','two')]), /EG2_MODEL_MISMATCH/);
  assert.equal(rerankAlignedPageV1([row('a',undefined)])[0].eg2Rank,null);
});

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
