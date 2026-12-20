import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeSymbolNominationsV1, symbolNominationTermsV1 } from './merge-symbol-nominations-v1.mjs';
const row = id => ({ chunkRowId: id, sourceRef: 'a.ts', sourceRevision: 's', workspaceRevision: 'w' });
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
