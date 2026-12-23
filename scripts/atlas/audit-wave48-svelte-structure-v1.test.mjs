import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectSvelte } from './audit-wave48-task-function-integrity-v1.mjs';

test('Svelte declarations retain independent module and instance byte spans', () => {
  const bytes = Buffer.from('<!-- 😀 -->\r\n<script module lang="ts">export function shared() { return 1; }</script>\r\n<script lang="ts">function local() { return 2; }</script>');
  const result = inspectSvelte(bytes, 'example.svelte');
  assert.equal(result.error, undefined);
  for (const [name, scope] of [['shared', 'module'], ['local', 'instance']]) {
    const declaration = result.declarations.find(d => d.name === name);
    assert.equal(declaration.scope, scope);
    assert.equal(declaration.qualifiedName, scope + '.' + name);
    assert.match(bytes.subarray(declaration.byteStart, declaration.byteEnd).toString(), new RegExp('function ' + name));
  }
});

test('invalid Svelte and invalid UTF-8 are refused', () => {
  assert.equal(inspectSvelte(Buffer.from('<script>function (</script>'), 'x.svelte').error, 'SVELTE_PARSE_DIAGNOSTICS');
  assert.equal(inspectSvelte(Buffer.from([255]), 'x.svelte').error, 'INVALID_UTF8');
});
