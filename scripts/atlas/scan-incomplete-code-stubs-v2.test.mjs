import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { classifyPath, reachableFromEntries, resolveSpecifier, scanBytes } from './scan-incomplete-code-stubs-v2.mjs';

test('byte spans and hashes are exact with CRLF and multi-byte text', () => {
  const bytes = Buffer.from('const a = "é😀";\r\n  // TODO: fix\r\nreturn new Float32Array(100);\r\n', 'utf8');
  const found = scanBytes('x.ts', bytes);
  assert.deepEqual(found.map((f) => [f.line, f.category]), [[2, 'TODO_OR_FIXME'], [3, 'POSSIBLE_ZERO_VECTOR']]);
  for (const f of found) {
    const span = bytes.subarray(f.startByte, f.endByte);
    assert.equal(createHash('sha256').update(span).digest('hex'), f.spanSha256);
    assert.equal(span.includes(0x0d), false);
  }
  assert.equal(bytes.subarray(found[0].startByte, found[0].endByte).toString(), '  // TODO: fix');
});

test('mock identifiers and not-implemented throws are candidates, never verified', () => {
  const found = scanBytes('y.ts', Buffer.from("const mockVector = x;\nthrow new Error('Not yet implemented');\nconst ok = 1;\n"));
  assert.deepEqual(found.map((f) => f.category), ['MOCK_OR_FAKE_IDENTIFIER', 'NOT_IMPLEMENTED']);
  assert.ok(found.every((f) => f.verified === false));
});

test('capitalised notes, snake_case and synthetic fallbacks are caught; lookalike words are not', () => {
  const lines = ['// Mock: run stages', 'def query_mock_ontology(term):', 'throw new Error("MOCK_CLASSIFIER_BLOCKED");', 'function generateFallbackEmbedding(text) {', 'a stubborn mockery of hammock'];
  assert.deepEqual(scanBytes('z.ts', Buffer.from(lines.join('\n'))).map((f) => [f.line, f.category]), [
    [1, 'MOCK_OR_FAKE_IDENTIFIER'], [2, 'MOCK_OR_FAKE_IDENTIFIER'], [3, 'MOCK_OR_FAKE_IDENTIFIER'], [4, 'SYNTHETIC_FALLBACK_VECTOR'],
  ]);
});

test('reachability follows relative, $lib and dynamic imports from route files only', () => {
  const source = {
    'sveltekit-frontend/src/routes/api/a/+server.ts': "import { x } from '$lib/server/used.js';",
    'sveltekit-frontend/src/lib/server/used.ts': "const m = await import('./lazy');",
    'sveltekit-frontend/src/lib/server/lazy.ts': '',
    'sveltekit-frontend/src/lib/server/orphan.ts': "import './used';",
  };
  const files = new Set(Object.keys(source));
  const reached = reachableFromEntries(files, (f) => source[f]);
  assert.equal(reached.has('sveltekit-frontend/src/lib/server/lazy.ts'), true);
  assert.equal(classifyPath('sveltekit-frontend/src/lib/server/orphan.ts', reached), 'APP_SOURCE_NOT_REACHED');
  assert.equal(classifyPath('sveltekit-frontend/src/lib/server/used.ts', reached), 'IMPORT_REACHABLE_FROM_APP_ENTRY');
  assert.equal(resolveSpecifier('a/b.ts', 'zod', files), null);
});

test('test and generated paths are separated from runtime candidates', () => {
  assert.equal(classifyPath('src/foo.spec.ts', new Set()), 'TEST_PATH');
  assert.equal(classifyPath('sveltekit-frontend/src/lib/server/grpc/generated/retrieval.ts', new Set()), 'GENERATED_PATH');
});
