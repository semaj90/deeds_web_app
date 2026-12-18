import test from 'node:test';
import assert from 'node:assert/strict';
import { observeSvelteVirtualSymbolsV1 } from './svelte-virtual-symbol-observations-v1.mjs';
import { createRequire } from 'node:module';
import path from 'node:path';
const require = createRequire(new URL('../../../sveltekit-frontend/package.json', import.meta.url));
const { Project } = require('ts-morph');

test('maps script and template identifiers to original UTF-8 bytes with compiler symbols', () => {
  const source = '<!-- 😀 -->\r\n<script lang="ts">let count = 1; function inc(){ count++; }</script>\r\n<button onclick={inc}>{count}</button>';
  const result = observeSvelteVirtualSymbolsV1(source, 'example.svelte');
  assert.equal(result.outcome, 'ANALYZED');
  assert.equal(result.canonicalAuthority, false);
  for (const item of result.observations) {
    assert.equal(Buffer.from(source).subarray(item.startByte, item.endByte).toString(), item.name);
  }
  assert.ok(result.observations.some(x => x.name === 'inc' && x.declarationName && x.symbolFound));
  assert.ok(result.observations.some(x => x.name === 'inc' && !x.declarationName && x.symbolFound));
  const call = result.observations.find(x => x.name === 'inc' && !x.declarationName);
  const declaration = result.observations.find(x => x.name === 'inc' && x.declarationName);
  assert.deepEqual(call.localDeclarationSpans, [{
    name: 'inc', startByte: declaration.startByte, endByte: declaration.endByte,
  }]);
  assert.ok(result.observations.every(x => x.name !== '$$render'));
});

test('preserves separate scoped declarations and rejects invalid markup', () => {
  const source = '<script>function a(){let x=1; return x;} function b(){let x=2; return x;}</script>';
  const result = observeSvelteVirtualSymbolsV1(source, 'example.svelte');
  const declarations = result.observations.filter(x => x.name === 'x' && x.declarationName);
  assert.equal(declarations.length, 2);
  assert.notEqual(declarations[0].startByte, declarations[1].startByte);
  const references = result.observations.filter(x => x.name === 'x' && !x.declarationName);
  assert.deepEqual(references.map(x => x.localDeclarationSpans[0]?.startByte), declarations.map(x => x.startByte));
  assert.equal(observeSvelteVirtualSymbolsV1('{#if a}<p>', 'example.svelte').outcome, 'TRANSFORM_ERROR');
});

test('records a resolved local import definition with its source digest and byte range', () => {
  const project = new Project({ useInMemoryFileSystem: true, compilerOptions: { noLib: true, moduleResolution: 2 } });
  const dir = path.resolve('virtual-svelte-fixture');
  const definition = 'export function compute() { return 1; }';
  project.createSourceFile(path.join(dir, 'helper.ts'), definition);
  const source = '<script lang="ts">import { compute } from "./helper";</script><button onclick={compute}>go</button>';
  const result = observeSvelteVirtualSymbolsV1(source, path.join(dir, 'Widget.svelte'), { project });
  const reference = result.observations.find(x => x.name === 'compute' && !x.declarationName);
  assert.ok(reference?.externalDeclarations.length);
  const target = reference.externalDeclarations[0];
  assert.equal(Buffer.from(definition).subarray(target.startByte, target.endByte).toString(), definition);
  assert.match(target.sourceSha256, /^sha256:[a-f0-9]{64}$/);
});
