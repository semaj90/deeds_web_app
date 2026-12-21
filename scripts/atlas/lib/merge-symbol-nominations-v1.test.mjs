import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeSymbolNominationsV1, symbolNominationTermsV1, orderQualifiedNominationsV1 } from './merge-symbol-nominations-v1.mjs';
const row = id => ({ chunkRowId: id, sourceRef: 'a.ts', sourceRevision: 's', workspaceRevision: 'w' });
test('restores retrieval order before applying the cap after an unordered join', () => {
  assert.deepEqual(orderQualifiedNominationsV1([row('c'), row('b'), row('a')], [row('a'), row('b'), row('c')], 2)
    .map(r => [r.chunkRowId, r.rank]), [['a', 0], ['b', 1]]);
  assert.throws(() => orderQualifiedNominationsV1([row('x')], [row('a')]), /IDENTITY_MISSING/);
});
test('extracts bounded identifier terms from questions without treating prose as symbols', () => {
  assert.deepEqual(symbolNominationTermsV1('Where is PacketReaderOptions used?'), ['PacketReaderOptions']);
  assert.deepEqual(symbolNominationTermsV1('cluster_centroids'), ['cluster_centroids']);
  assert.deepEqual(symbolNominationTermsV1('ordinary words in prose'), []);
});
test('merges exact nominations in stable order and rejects conflicting physical identities', () => {
  assert.deepEqual(mergeSymbolNominationsV1([row('a')], [row('a'), row('b')]), [row('a'), row('b')]);
  assert.deepEqual(mergeSymbolNominationsV1([row('a')], [{ ...row('a'), sourceRevision: 'other' }, row('b')]), [row('b')]);
  assert.deepEqual(mergeSymbolNominationsV1([row('a')], [row('b')], 1), [row('a')]);
  assert.throws(() => mergeSymbolNominationsV1([{}], []), /NOMINATION_IDENTITY_INVALID/);
  assert.throws(() => mergeSymbolNominationsV1([], [], 0), /NOMINATION_LIMIT_INVALID/);
});
