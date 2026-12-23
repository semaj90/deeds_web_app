import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dispatch } from './atlas-tools-mcp.mjs';

const root = new URL('../../../', import.meta.url);
const rel = '.tmp/atlas/symbol-ace-align-test/fixture.ts';
const source = "// caf\u00e9 \ud83d\ude00\nexport function alpha() { return 1; }\nexport const beta = () => alpha();\nclass C { gamma() {} }\nfor (const [k, v] of [[1, 2]]) {}\n";
mkdirSync(new URL('.tmp/atlas/symbol-ace-align-test/', root), { recursive: true });
writeFileSync(new URL(rel, root), '\ufeff' + source);

const call = (args) => dispatch('tools/call', { name: 'align_symbols_ace_packet', arguments: args }, 1);

test('tool aligns CST and AST by exact byte span and verifies the packet', async () => {
  const response = await call({ file: rel, registry: false });
  const body = JSON.parse(response.content[0].text);
  assert.deepEqual(body.symbols.map((s) => [s.name, s.alignment]), [['alpha', 'ALIGNED'], ['beta', 'ALIGNED'], ['C', 'ALIGNED'], ['gamma', 'ALIGNED'], ['[k, v]', 'ALIGNED']]);
  const bytes = Buffer.from('\ufeff' + source);
  for (const s of body.symbols) assert.equal(bytes.subarray(s.nameStartByte, s.nameEndByte).toString(), s.name);
  assert.equal(body.writesPerformed, false);
  assert.deepEqual(body.symbols.map((s) => s.registryKind), ['function', 'function', 'class', 'method', null]);
  // five symbols: bits 0-4 set, three zero tail bits; registry skipped, so every nibble is 0
  assert.equal(body.ordinalMasks.alignedHex, '1f');
  assert.equal(body.ordinalMasks.needsActionHex, '1f');
  assert.equal(body.ordinalMasks.registryStateNibblesHex, '000000');
  assert.ok(body.acePacket.integrity.packet_checksum.startsWith('sha256:'));
});

test('svelte script blocks keep the byte offsets of the whole file', async () => {
  const svelteRel = '.tmp/atlas/symbol-ace-align-test/fixture.svelte';
  const markup = '<!-- <script>const hidden = 1;</script> caf\u00e9 \ud83d\ude00 -->\n<script module lang="ts">\n  export const kind = () => 1;\n</script>\n<script lang="ts" generics="T extends Record<string, unknown>">\n  let { value }: { value: T } = $props();\n  function show() { return value; }\n</script>\n<p>caf\u00e9 {show()}</p>\n';
  writeFileSync(new URL(svelteRel, root), markup);
  const body = JSON.parse((await call({ file: svelteRel, registry: false })).content[0].text);
  assert.deepEqual(body.symbols.map((s) => [s.name, s.alignment]), [['kind', 'ALIGNED'], ['{ value }', 'ALIGNED'], ['show', 'ALIGNED']]);
  const bytes = Buffer.from(markup);
  for (const s of body.symbols) assert.equal(bytes.subarray(s.nameStartByte, s.nameEndByte).toString(), s.name);
  assert.equal(body.language, 'svelte');
  assert.equal(body.cstHasError, false);
});

test('tool refuses a path outside the repository', async () => {
  const response = await call({ file: '../outside.ts', registry: false });
  assert.match(JSON.stringify(response), /FILE_OUTSIDE_REPOSITORY|ENOENT/);
});
