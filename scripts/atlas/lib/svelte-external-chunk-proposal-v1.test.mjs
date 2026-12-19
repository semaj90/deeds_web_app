import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { proposeSvelteExternalChunkLinksV1 as propose } from './svelte-external-chunk-proposal-v1.mjs';

function fixture() {
  const sourceBytes = Buffer.from('const value = 1;');
  const sourceRevision = 'sha256:' + createHash('sha256').update(sourceBytes).digest('hex');
  const target = { sourceRef: 'target.ts', sourceBytes, observation: { sourceRevision, observations: [
    { name: 'value', startByte: 6, endByte: 11, declarationName: true, symbolFound: true, declarationKinds: ['VariableDeclaration'] },
  ] }, proposals: [{ name: 'value', startByte: 6, endByte: 11, status: 'SOURCE_CHUNK_PROPOSAL', chunkId: 'chunk-1' }] };
  const source = { sourceRef: 'view.svelte', observation: { observations: [{ startByte: 20, endByte: 25,
    declarationName: false, externalDeclarations: [{ filePath: 'C:/target.ts', sourceSha256: sourceRevision,
      startByte: 0, endByte: 15, kind: 'VariableDeclaration' }] }] } };
  return { target, source, args: { sourceByPath: new Map([['C:/target.ts', target]]), sources: [source] } };
}
test('links only independently verified target declarations and chunks', () => {
  const f = fixture();
  assert.equal(propose(f.args).results[0].targetChunkId, 'chunk-1');
  f.target.sourceBytes[0] = 0;
  assert.equal(propose(f.args).results[0].status, 'TARGET_SOURCE_UNVERIFIED');
});
test('rejects ambiguous declarations and unverified chunk proposals', () => {
  const f = fixture();
  f.target.observation.observations.push({ ...f.target.observation.observations[0] });
  assert.equal(propose(f.args).results[0].status, 'TARGET_DECLARATION_AMBIGUOUS');
  f.target.observation.observations.pop();
  f.target.proposals[0].status = 'AMBIGUOUS_CHUNK';
  assert.equal(propose(f.args).results[0].status, 'TARGET_CHUNK_UNVERIFIED');
});
