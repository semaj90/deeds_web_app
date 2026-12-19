import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { qualifyNormalizedLineEndingSpanV1 } from './chunk-source-span-v1.mjs';
import { observeSvelteVirtualSymbolsV1 } from './svelte-virtual-symbol-observations-v1.mjs';
import { proposeSvelteCompilerChunkBindingsV1 as propose } from './svelte-compiler-chunk-proposal-v1.mjs';

function fixture() {
  const source = '<!-- 😀 -->\r\n<script>let count=1;</script><button>{count}</button>';
  const sourceBytes = Buffer.from(source), sourceRef = 'a.svelte', workspaceRevision = 'ws';
  const sourceRevision = 'sha256:' + createHash('sha256').update(sourceBytes).digest('hex');
  const content = source.replaceAll('\r\n', '\n');
  const descriptor = qualifyNormalizedLineEndingSpanV1({ sourceBytes, chunkContent: content, sourceRef });
  const observation = { ...observeSvelteVirtualSymbolsV1(source, sourceRef), sourceRef, sourceRevision, workspaceRevision };
  return { sourceBytes, sourceRef, sourceRevision, workspaceRevision, observation, chunks: [{ chunkId: 'chunk', content, descriptor }] };
}
test('binds script and template identifiers without assigning canonical symbols', () => {
  const result = propose(fixture());
  assert.ok(result.results.some(r => r.name === 'count' && r.localTarget));
  assert.ok(result.results.some(r => r.name === 'count' && r.targetChunkId === 'chunk' && r.targetStatus === 'SOURCE_CHUNK_PROPOSAL'));
  assert.ok(result.results.every(r => r.status === 'SOURCE_CHUNK_PROPOSAL' && r.symbolVersionId === null));
});
test('rejects altered source and chunk bytes, and refuses ambiguous containment', () => {
  let f = fixture(); f.chunks[0].content += 'x';
  assert.throws(() => propose(f), /CHUNK_UNVERIFIED/);
  f = fixture(); f.sourceRevision = 'stale';
  assert.throws(() => propose(f), /SOURCE_MISMATCH/);
  f = fixture(); f.chunks.push({ ...f.chunks[0], chunkId: 'other' });
  assert.ok(propose(f).results.every(r => r.status === 'AMBIGUOUS_CHUNK' && r.chunkId === null));
});
test('does not bind a reference to an unobserved or ambiguous declaration', () => {
  const f = fixture();
  const declaration = f.observation.observations.find(o => o.name === 'count' && o.declarationName);
  f.observation.observations.push({ ...declaration });
  const reference = propose(f).results.find(r => r.name === 'count' && r.localTarget);
  assert.equal(reference.targetStatus, 'DECLARATION_UNVERIFIED');
  assert.equal(reference.targetChunkId, null);
});
