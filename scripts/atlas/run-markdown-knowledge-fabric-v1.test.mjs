import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyMarkdownAuthorityV1,
  extractMarkdownStructureV1,
} from './run-markdown-knowledge-fabric-v1.mts';

test('classifyMarkdownAuthorityV1 separates normative specs, historical reports, and excluded dirs', () => {
  assert.equal(classifyMarkdownAuthorityV1('openspec/changes/foo/tasks.md'), 'NORMATIVE_REQUIREMENT');
  assert.equal(classifyMarkdownAuthorityV1('openspec/changes/foo/spec.md'), 'NORMATIVE_REQUIREMENT');
  assert.equal(classifyMarkdownAuthorityV1('docs/reports/audit.md'), 'HISTORICAL_REPORT');
  assert.equal(classifyMarkdownAuthorityV1('.okf/corpora/keyword-corpus.yaml'), 'API_DOCUMENTATION');
  assert.equal(classifyMarkdownAuthorityV1('node_modules/pkg/README.md'), 'EXCLUDED');
});

test('extractMarkdownStructureV1 parses headings, checklists, TS declaration fences, and UTF-16/UTF-8 parity', () => {
  const md = [
    '# Title 🚀',
    '- [ ] Open task',
    '- [x] Done task',
    '```ts',
    'export function demoHelper(x: number): number { return x + 1; }',
    '```',
  ].join('\r\n');
  const parsed = extractMarkdownStructureV1('docs/demo.md', Buffer.from(md, 'utf8'), []);
  assert.equal(parsed.hasCrlf, true);
  assert.equal(parsed.lspParityOk, true);
  assert.equal(parsed.headingCount, 1);
  assert.deepEqual(parsed.checklists, { open: 1, done: 1, other: 0 });
  assert.equal(parsed.codeFences.length, 1);
  assert.equal(parsed.codeFences[0].lang, 'ts');
  assert.equal(parsed.codeFences[0].hasDeclaration, true);
});
