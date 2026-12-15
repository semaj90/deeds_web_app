import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { proposeMarkdownSectionsV1, classifyGapP5SectionV1 } from './plan-nary-markdown-section-bindings-v1.mjs';

test('triages requirement references without claiming implementation', () => {
  assert.equal(classifyGapP5SectionV1('Backfill source_revision for semantic_768'), 'RELEVANT');
  assert.equal(classifyGapP5SectionV1('semantic_768 search'), 'AMBIGUOUS');
  assert.equal(classifyGapP5SectionV1('unrelated heading'), 'IRRELEVANT');
});

const bytes = Buffer.from('# API\r\n\r\n## Café\r\nexample text\r\n');
const sourceRevision = 'sha256:' + createHash('sha256').update(bytes).digest('hex');
const input = { bytes, sourceRef: 'docs/a.md', sourceRevision, workspaceRevision: 'w1', content: 'example text' };

test('produces stable section proposals with UTF-8 byte offsets', () => {
  const result = proposeMarkdownSectionsV1(input);
  assert.equal(result.reason, 'SECTION_PROPOSALS_ONLY');
  assert.equal(bytes.subarray(result.startByte, result.endByte).toString(), input.content);
  assert.deepEqual(result.sections, proposeMarkdownSectionsV1(input).sections);
  assert.ok(result.sections.every((s) => s.overlapBytes > 0 && !('text' in JSON.parse(JSON.stringify(s)))));
});
test('rejects stale, missing and ambiguous chunk bytes', () => {
  assert.equal(proposeMarkdownSectionsV1({ ...input, sourceRevision: 'sha256:wrong' }).reason, 'SOURCE_REVISION_MISMATCH');
  assert.equal(proposeMarkdownSectionsV1({ ...input, content: 'missing' }).reason, 'CHUNK_BYTES_NOT_FOUND');
  assert.equal(proposeMarkdownSectionsV1({ ...input, content: '#' }).reason, 'CHUNK_BYTES_AMBIGUOUS');
});
