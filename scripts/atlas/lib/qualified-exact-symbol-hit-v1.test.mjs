import test from 'node:test';
import assert from 'node:assert/strict';
import { qualifiedExactSymbolHitsV1, resolveQualifiedSymbolSpanV1, extractQualifiedSymbolQueryTermsV1,
  resolveUniqueQualifiedSymbolHitV1, resolveQualifiedSymbolAnchorV1 } from './qualified-exact-symbol-hit-v1.mjs';

const sourceBytes = Buffer.from('const café = 1; const cafeExtra = 2;');
const doc = { candidateId: 'c', sourceRef: 'f.ts', sourceRevision: 's', workspaceRevision: 'w',
  byteStart: 0, byteEnd: sourceBytes.length, sourceBytes };
const symbol = { chunk_row_id: 'c', source_ref: 'f.ts', source_revision: 's', workspace_revision: 'w',
  symbol_version_id: 'v', qualified_name: 'café', byte_start: 0, byte_end: 16 };

test('binds a cross-chunk declaration only at its name anchor', () => {
  const bytes = Buffer.from('class Example {\n  method() {}\n}');
  const document = { ...doc, sourceBytes: bytes, byteStart: 0, byteEnd: 15 };
  const record = { ...symbol, qualified_name: 'Example', byte_start: 0, byte_end: bytes.length };
  assert.equal(resolveQualifiedSymbolSpanV1(document, record, 'Example'), null);
  assert.deepEqual(resolveQualifiedSymbolAnchorV1(document, record, 'Example'),
    { startByte: 0, endByte: bytes.length, space: 'raw', nameStartByte: 6, nameEndByte: 13 });
  assert.equal(resolveQualifiedSymbolAnchorV1({ ...document, byteStart: 14 }, record, 'Example'), null);
  assert.equal(resolveQualifiedSymbolAnchorV1(document, { ...record, source_revision: 'old' }, 'Example'), null);
  assert.equal(resolveUniqueQualifiedSymbolHitV1(document, [record], ['Example']), null);
  const declaration = { name: 'Example', node_type: 'class_declaration', byte_start: 0, byte_end: bytes.length };
  assert.equal(resolveUniqueQualifiedSymbolHitV1(document, [record], ['Example'], [declaration]), 'v');
  assert.equal(resolveUniqueQualifiedSymbolHitV1(document, [record], ['Example'], [{ ...declaration, name: 'Other' }]), null);
  assert.equal(resolveUniqueQualifiedSymbolHitV1(document, [record], ['Example'], [{ ...declaration, node_type: 'call_expression' }]), null);
});

test('anchors the identifier capture rather than the declaration keyword', () => {
  const bytes = Buffer.from('class className {}');
  const document = { ...doc, sourceBytes: bytes, byteStart: 6, byteEnd: bytes.length };
  const record = { ...symbol, qualified_name: 'className', byte_start: 0, byte_end: bytes.length };
  assert.equal(resolveQualifiedSymbolAnchorV1(document, record, 'className')?.nameStartByte, 6);
});
test('requires exact query, current identity and UTF-8 source evidence', () => {
  assert.equal(qualifiedExactSymbolHitsV1(doc, [symbol], 'café').length, 1);
  for (const changes of [{ source_revision: 'old' }, { workspace_revision: 'old' }, { chunk_row_id: 'other' },
    { byte_end: 10 }, { byte_end: 999 }, { symbol_version_id: '' }]) {
    assert.equal(qualifiedExactSymbolHitsV1(doc, [{ ...symbol, ...changes }], 'café').length, 0);
  }
  assert.equal(qualifiedExactSymbolHitsV1(doc, [symbol], 'cafe').length, 0);
});
test('rejects substring matches inside a different identifier', () => {
  const s = { ...symbol, qualified_name: 'cafe', byte_end: sourceBytes.length };
  assert.equal(qualifiedExactSymbolHitsV1(doc, [s], 'cafe').length, 0);
});

test('resolves raw and normalized offsets and rejects ambiguous interpretations', () => {
  const bytes = Buffer.from('\r\n\r\n\r\nconst foo = 1;\r\nconst foo = 2;');
  const document = { ...doc, sourceBytes: bytes, byteStart: 0, byteEnd: bytes.length };
  const record = { ...symbol, qualified_name: 'foo', byte_start: 3, byte_end: 17 };
  assert.deepEqual(resolveQualifiedSymbolSpanV1(document, record, 'foo'),
    { startByte: 6, endByte: 20, space: 'crlf_to_lf_v1' });
  const repeated = Buffer.from('\r\n'.repeat(10) + 'const foo;const foo;');
  const ambiguous = { ...record, byte_start: 20, byte_end: 29 };
  assert.equal(resolveQualifiedSymbolSpanV1({ ...document, sourceBytes: repeated, byteEnd: repeated.length }, ambiguous, 'foo'), null);
  const raw = { ...record, byte_start: 6, byte_end: 20 };
  assert.deepEqual(resolveQualifiedSymbolSpanV1(document, raw, 'foo'), { startByte: 6, endByte: 20, space: 'raw' });
});

test('binds a query term only to a unique revision-qualified declaration', () => {
  const terms = extractQualifiedSymbolQueryTermsV1('where is café used');
  assert.equal(resolveUniqueQualifiedSymbolHitV1(doc, [symbol], terms), 'v');
  assert.equal(resolveUniqueQualifiedSymbolHitV1(doc, [symbol, { ...symbol, symbol_version_id: 'other' }], terms), null);
  assert.equal(resolveUniqueQualifiedSymbolHitV1(doc, [{ ...symbol, source_revision: 'stale' }], terms), null);
  assert.deepEqual(extractQualifiedSymbolQueryTermsV1('Foo.bar Foo.bar'), ['Foo.bar']);
});

test('recognizes language declarations and rejects calls and unsupported syntax', () => {
  for (const [sourceRef, text, accepted] of [
    ['a.py', 'async def resolve_packet(x):\n  return x', true],
    ['a.py', 'class resolve_packet: pass', true],
    ['a.go', 'func (s *Server) resolve_packet() {}', true],
    ['a.rs', 'pub async fn resolve_packet() {}', true],
    ['a.ts', 'export async function resolve_packet() {}', true],
    ['a.py', 'resolve_packet(x)', false],
    ['a.ts', 'other.resolve_packet()', false],
    ['a.txt', 'function resolve_packet() {}', false],
  ]) {
    const bytes = Buffer.from(text);
    const document = { ...doc, sourceRef, sourceBytes: bytes, byteEnd: bytes.length };
    const record = { ...symbol, source_ref: sourceRef, qualified_name: 'resolve_packet', byte_start: 0, byte_end: bytes.length };
    assert.equal(Boolean(resolveQualifiedSymbolSpanV1(document, record, 'resolve_packet')), accepted, sourceRef + ':' + text);
  }
});

test('method declarations require registry kind and a body', () => {
  for (const [text, expected] of [['async resolve_packet(x: string): Promise<void> {', true],
    ['resolve_packet(x);', false], ['other.resolve_packet(x)', false], ['resolve_packet(x: string): void;', false]]) {
    const bytes = Buffer.from(text);
    const document = { ...doc, sourceRef: 'a.ts', sourceBytes: bytes, byteEnd: bytes.length };
    const record = { ...symbol, source_ref: 'a.ts', symbol_kind: 'method', qualified_name: 'resolve_packet',
      byte_start: 0, byte_end: bytes.length };
    assert.equal(Boolean(resolveQualifiedSymbolSpanV1(document, record, 'resolve_packet')), expected);
  }
});

test('SQL declarations accept qualified names and reject references', () => {
  for (const [text, expected] of [['CREATE TABLE IF NOT EXISTS public.foo (id int)', true],
    ['create unique index "foo" on bar(id)', true], ['SELECT foo FROM bar', false],
    ['DROP TABLE foo', false], ['CREATE TABLE foobar (id int)', false]]) {
    const bytes = Buffer.from(text);
    const document = { ...doc, sourceRef: 'a.sql', sourceBytes: bytes, byteEnd: bytes.length };
    const record = { ...symbol, source_ref: 'a.sql', qualified_name: 'foo', byte_start: 0, byte_end: bytes.length };
    assert.equal(Boolean(resolveQualifiedSymbolSpanV1(document, record, 'foo')), expected, text);
  }
});
