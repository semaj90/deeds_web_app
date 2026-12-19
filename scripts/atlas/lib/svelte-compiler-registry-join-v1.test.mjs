import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { joinSvelteCompilerRegistryV1 as join } from './svelte-compiler-registry-join-v1.mjs';
import { observeSvelteVirtualSymbolsV1 } from './svelte-virtual-symbol-observations-v1.mjs';

function fixture() {
  const source = '<!-- 😀 -->\r\n<script lang="ts">let count = 1; function inc(){ count++; }</script><button onclick={inc}>{count}</button>';
  const bytes = Buffer.from(source), revision = 'sha256:' + createHash('sha256').update(bytes).digest('hex');
  const start = bytes.indexOf('function inc'), end = bytes.indexOf('}', start) + 1;
  const document = { candidateId: 'chunk', sourceRef: 'a.svelte', sourceRevision: revision, workspaceRevision: 'ws',
    byteStart: 0, byteEnd: bytes.length, sourceBytes: bytes };
  const observation = { ...observeSvelteVirtualSymbolsV1(source, 'a.svelte'), sourceRef: 'a.svelte', sourceRevision: revision, workspaceRevision: 'ws' };
  const symbols = [{ chunk_row_id: 'chunk', source_ref: 'a.svelte', source_revision: revision, workspace_revision: 'ws',
    symbol_version_id: 'version', qualified_name: 'inc', byte_start: start, byte_end: end, packet_key: 'packet' }];
  return { document, observation, symbols };
}
test('joins compiler declaration and template reference by exact original bytes', () => {
  const result = join(fixture());
  assert.equal(result.joined.length, 1);
  assert.equal(result.joined[0].symbolVersionId, 'version');
  assert.equal(result.joined[0].references.length, 1);
  assert.equal(result.canonicalAuthority, false);
});
test('rejects stale observations and forged byte spans; excludes wrong registry identities', () => {
  let f = fixture(); f.observation.workspaceRevision = 'old';
  assert.throws(() => join(f), /SOURCE_MISMATCH/);
  f = fixture(); f.observation.observations[0].startByte++;
  assert.throws(() => join(f), /SPAN_MISMATCH/);
  f = fixture(); f.symbols[0].chunk_row_id = 'other';
  assert.equal(join(f).joined.length, 0);
});
