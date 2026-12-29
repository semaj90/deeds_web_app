import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

import { extractSymbolsFromSource, extractSymbolsFromSourceGuarded } from './ts-ast-extractor.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const admittedHangingSource = path.join(
  repoRoot,
  '.tmp',
  'workspace-source-snapshots',
  '6288726b73626ae58905b5ebdea42e709cb1af67b3e16186bcd8b2b88a89d98b',
  'scripts',
  'atlas',
  'audit-qdrant-noise.mjs',
);

test('extracts a top-level function with correct byte offsets and fingerprint', () => {
  const source = `export function PATCH() { return authorizeCase(); }\n`;
  const symbols = extractSymbolsFromSource(source, 'fixture.ts');

  const fn = symbols.find((s) => s.kind === 'function' && s.name === 'PATCH');
  assert.ok(fn, 'expected a function symbol named PATCH');
  assert.equal(fn.start_byte, source.indexOf('export function PATCH'));
  assert.equal(fn.end_byte, source.indexOf('\n'));
  assert.equal(fn.parent_chain.length, 0);

  const expectedText = source.slice(fn.start_byte, fn.end_byte);
  assert.equal(fn.signature_text, expectedText.slice(0, 400));
  assert.equal(fn.ast_fingerprint, crypto.createHash('sha256').update(expectedText).digest('hex'));
  assert.equal(fn.ast_fingerprint.length, 64);
});

test('a function declared inside another function carries a parent_chain entry', () => {
  // Class bodies hold MethodDeclaration nodes, not FunctionDeclaration nodes -- out of scope
  // for this v1 extractor's handled-kind list (function/class/interface/import/export/enum/
  // type_alias). A nested function DECLARATION (only valid inside another function/module body)
  // is the correct fixture for exercising the parent_chain container-stack mechanism.
  const source = `function outer() {\n  function inner() { return 1; }\n  return inner();\n}\n`;
  const symbols = extractSymbolsFromSource(source, 'fixture.ts');

  const outer = symbols.find((s) => s.kind === 'function' && s.name === 'outer');
  assert.ok(outer, 'expected function symbol outer');
  assert.equal(outer.parent_chain.length, 0);

  const inner = symbols.find((s) => s.kind === 'function' && s.name === 'inner');
  assert.ok(inner, 'expected nested function symbol inner');
  assert.deepEqual(inner.parent_chain, [{ kind: 'function', name: 'outer' }]);
});

test('interface, enum, and type_alias declarations are all captured', () => {
  const source = [
    'interface Shape { area(): number; }',
    'enum Color { Red, Green, Blue }',
    'type Point = { x: number; y: number };',
  ].join('\n');
  const symbols = extractSymbolsFromSource(source, 'fixture.ts');

  assert.ok(symbols.some((s) => s.kind === 'interface' && s.name === 'Shape'));
  assert.ok(symbols.some((s) => s.kind === 'enum' && s.name === 'Color'));
  assert.ok(symbols.some((s) => s.kind === 'type_alias' && s.name === 'Point'));
});

test('top-level exported const/let/var declarations are captured using constant/variable kinds', () => {
  const source = [
    'const internalOnly = 0;',
    'export const pool = { max: 10 };',
    'export let activeCount = 1;',
    'export const A = 1, B = 2;',
    'export const { x } = { x: 1 };',
    'export function fn() { const local = 2; return local; }',
  ].join('\n');
  const symbols = extractSymbolsFromSource(source, 'fixture.ts');

  const poolSym = symbols.find((s) => s.kind === 'constant' && s.name === 'pool');
  assert.ok(poolSym, 'expected constant symbol pool');
  assert.equal(source.slice(poolSym.start_byte, poolSym.end_byte), 'pool = { max: 10 }');
  assert.equal(poolSym.parent_chain.length, 0);

  assert.ok(symbols.some((s) => s.kind === 'variable' && s.name === 'activeCount'));
  assert.ok(symbols.some((s) => s.kind === 'constant' && s.name === 'A'));
  assert.ok(symbols.some((s) => s.kind === 'constant' && s.name === 'B'));
  assert.ok(!symbols.some((s) => s.name === 'internalOnly'));
  assert.ok(!symbols.some((s) => s.name === 'local'));
  assert.ok(!symbols.some((s) => s.name === 'x'));
});

test('two structurally different symbols never collide on ast_fingerprint', () => {
  const source = `function a() { return 1; }\nfunction b() { return 2; }\n`;
  const symbols = extractSymbolsFromSource(source, 'fixture.ts');
  const fingerprints = symbols.map((s) => s.ast_fingerprint);
  assert.equal(new Set(fingerprints).size, fingerprints.length);
});

test('malformed syntax fails closed with PARSE_FAILED', () => {
  assert.throws(
    () => extractSymbolsFromSource('const value = ;', 'malformed.ts'),
    (err) => err.code === 'PARSE_FAILED' && /malformed\.ts:1:15/.test(err.message),
  );
});

test('guarded extraction returns the same symbols as the in-process parse for valid source', () => {
  const source = `export function PATCH() { return 1; }\ninterface Shape { area(): number; }\n`;
  assert.deepEqual(
    extractSymbolsFromSourceGuarded(source, 'fixture.ts', 20_000),
    extractSymbolsFromSource(source, 'fixture.ts'),
  );
});

test(
  'admitted audit-qdrant-noise.mjs bytes fail fast as PARSE_TIMEOUT instead of stalling',
  { skip: !fs.existsSync(admittedHangingSource) && 'admitted snapshot not present' },
  () => {
    const content = fs.readFileSync(admittedHangingSource, 'utf8');
    const started = Date.now();
    assert.throws(
      () => extractSymbolsFromSourceGuarded(content, 'audit-qdrant-noise.mjs', 3_000),
      (err) => err.code === 'PARSE_TIMEOUT',
    );
    assert.ok(Date.now() - started < 15_000, 'guard must return near its timeout, not hang');
  },
);
