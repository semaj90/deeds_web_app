import assert from 'node:assert/strict';
import test from 'node:test';
import { planStructuralResidualsV1, structuralHierarchyV1 } from './structural-chunk-units-v1.mjs';

test('structural residuals preserve UTF-8 bytes and remain source-only', async () => {
  const bytes = Buffer.from('é😀\nfunction f() {}\n漢字 tail');
  const start = bytes.indexOf('function'), end = start + Buffer.byteLength('function f() {}');
  const result = await planStructuralResidualsV1({ bytes, sourceRef: 'a.js', spans: [[start, end]],
    countTokens: async inputs => inputs.map(s => s.length), maxTokens: 50 });
  assert.deepEqual(result.remainingNonWhitespace, []);
  assert.ok(result.chunks.length > 0);
  for (const chunk of result.chunks) {
    assert.equal(bytes.subarray(chunk.byteStart, chunk.byteEnd).toString(), chunk.content);
    assert.ok(chunk.tokenCount <= 50);
    assert.equal(chunk.authority, 'SOURCE_TEXT_ONLY_NO_SYMBOL_ASSERTION');
  }
});

test('structural residuals reject invalid byte boundaries and token responses', async () => {
  const args = { bytes: Buffer.from('éabc'), sourceRef: 'a.js', countTokens: async () => [] };
  await assert.rejects(planStructuralResidualsV1({ ...args, spans: [[1, 3]] }), /SPAN_INVALID/);
  await assert.rejects(planStructuralResidualsV1({ ...args, spans: [] }), /TOKEN_COUNT_RESPONSE_INVALID/);
});

test('hierarchy links nested declarations across budgets and indexes each span once', () => {
  const bytes = Buffer.from('éabcdefghij');
  const roots = [{ name: 'parent', span: [0, 12], children: [
    { name: 'child', span: [2, 6], children: [] },
  ] }];
  const units = structuralHierarchyV1({ bytes, roots, tokensOf: n => n.name === 'parent' ? 200 : 50, limits: [128, 256, 512] });
  assert.deepEqual(units.map(u => [u.name, u.parentSpan, u.limits]), [
    ['parent', null, [256, 512]], ['child', [0, 12], [128]],
  ]);
});

test('hierarchy rejects invalid token counts and crossing spans', () => {
  const bytes = Buffer.from('abcdef');
  const roots = [{ name: 'a', span: [0, 4], children: [] }, { name: 'b', span: [2, 6], children: [] }];
  assert.throws(() => structuralHierarchyV1({ bytes, roots, tokensOf: () => 2 }), /CROSSING_SPANS/);
  assert.throws(() => structuralHierarchyV1({ bytes, roots, tokensOf: () => NaN }), /SPAN_INVALID/);
});
import { assertCompleteAstScan } from './source-observation-http-v1.mjs';
import {
  buildTree, candidates, classifyUnit, collapse, compareOldSpan, coverage, expandToLines,
  isLineAligned, overlappingPairs, selectUnits, spanProblem, uncoveredNonWhitespaceRanges,
} from './structural-chunk-units-v1.mjs';

const source = 'export function f(a) {\n  return a;\n}\nexport const g = async () => { await x(); };\n';
const bytes = Buffer.from(source, 'utf8');
const at = (needle, tail) => {
  const start = source.indexOf(needle);
  return { start_byte: start, end_byte: source.indexOf(tail, start) + tail.length };
};
const chunk = (node_type, kind, name, range) => ({ node_type, kind, name, ...range });
// Same nesting the live parser returned for this shape: wrapper, declaration, and the value inside a declarator.
const chunks = [
  chunk('export_statement', 'export', null, at('export function', '\n}')),
  chunk('function_declaration', 'function', 'f', at('function f', '\n}')),
  chunk('export_statement', 'export', null, at('export const', 'x(); };')),
  chunk('variable_declarator', 'function', 'g', at('g = async', 'x(); }')),
  chunk('arrow_function', 'function', null, at('async ()', 'x(); }')),
];
const file = { engine: 'treesitter-chunker', rootHasError: false, syntaxStatus: 'CLEAN' };

test('wrapper and value nodes collapse into one named, line-aligned unit each', () => {
  const roots = buildTree(chunks).roots.map(collapse);
  candidates(bytes, roots);
  const units = selectUnits(roots, () => 10, 512);
  assert.deepEqual(units.map((u) => u.node.name), ['f', 'g']);
  for (const u of units) assert.equal(isLineAligned(bytes, ...u.node.span), true);
  assert.equal(overlappingPairs(units.map((u) => u.node.span)), 0);
  assert.deepEqual(units.map((u) => classifyUnit(u, file).category), ['COMPLETE_DECLARATION', 'COMPLETE_DECLARATION']);
  const { covered, total } = coverage(bytes, units.map((u) => u.node.span));
  assert.equal(covered, total);
});

test('an oversize parent yields its children; an oversize leaf is reported, not cut', () => {
  const nested = [
    chunk('class_declaration', 'class', 'C', { start_byte: 0, end_byte: 30 }),
    chunk('method_definition', 'method', 'm', { start_byte: 10, end_byte: 20 }),
  ];
  const roots = buildTree(nested).roots;
  candidates(Buffer.alloc(30, 0x61), roots);
  const split = selectUnits(roots, (n) => (n.name === 'C' ? 900 : 40), 512);
  assert.deepEqual(split.map((u) => classifyUnit(u, file)), [{ category: 'STRUCTURAL_SUBCHUNK', reason: 'PARENT_OVER_WINDOW' }]);
  const leaf = selectUnits(roots, () => 900, 512);
  assert.equal(classifyUnit(leaf[0], file).category, 'OVERSIZE_NEEDS_SPLIT');
});

test('fallback parser, parse errors and unnamed chunks are never complete declarations', () => {
  const unit = { node: { kind: 'function', name: 'f', parent: null }, fromSplit: false, oversize: false };
  assert.equal(classifyUnit(unit, { ...file, engine: 'tree-sitter-language-pack' }).reason, 'FALLBACK_PARSER');
  assert.equal(classifyUnit(unit, { ...file, rootHasError: true }).reason, 'PARSE_ERRORS');
  assert.equal(classifyUnit({ ...unit, node: { kind: 'function', name: null } }, file).reason, 'UNNAMED');
});

test('line expansion never swallows other code on the same line', () => {
  const two = Buffer.from('a(); function h() {} b();\n');
  assert.deepEqual(expandToLines(two, 5, 20), [5, 20]);
});

test('span check rejects out-of-bounds and mid-character offsets, accepts CRLF and astral text', () => {
  const text = 'const s = "é😀";\r\nlet y;\r\n';
  const raw = Buffer.from(text, 'utf8');
  const emoji = raw.indexOf(Buffer.from('😀'));
  assert.equal(spanProblem(raw, text, 0, raw.length), null);
  assert.equal(spanProblem(raw, text, emoji, emoji + 4), null);
  assert.equal(spanProblem(raw, text, emoji + 1, emoji + 4), 'SPAN_NOT_UTF8_BOUNDARY');
  assert.equal(spanProblem(raw, text, 0, raw.length + 1), 'SPAN_OUT_OF_BOUNDS');
  assert.equal(spanProblem(raw, text, 4, 4), 'SPAN_INVALID');
});

test('old snippet comparison counts cut declarations', () => {
  const units = [{ span: [0, 40], category: 'COMPLETE_DECLARATION' }];
  const result = compareOldSpan(Buffer.alloc(60, 0x61), [10, 30], units);
  assert.deepEqual([result.oldLineAligned, result.insideOneUnit, result.declarationsCut], [false, true, 1]);
});

test('child selection reports non-whitespace gaps while allowing whitespace gaps', () => {
  const bytes = Buffer.from('class C {\n  method();\n}\n');
  const parent = [0, bytes.indexOf('\n}') + 1];
  const methodStart = bytes.indexOf('method');
  const methodEnd = bytes.indexOf(';', methodStart) + 1;
  assert.deepEqual(uncoveredNonWhitespaceRanges(bytes, parent, [[methodStart, methodEnd]]), [[0, methodStart]]);
  assert.deepEqual(uncoveredNonWhitespaceRanges(bytes, [methodStart, methodEnd], [[methodStart, methodEnd]]), []);
});

test('only a complete scan receipt is accepted as evidence', () => {
  assert.throws(() => assertCompleteAstScan({}), /MISSING_RECEIPT/);
  assert.throws(() => assertCompleteAstScan({ scan_completeness: 'PARTIAL_AST_FAILED' }), /AST_SCAN_INCOMPLETE/);
  assert.equal(assertCompleteAstScan({ scan_completeness: 'COMPLETE' }).complete, true);
});
