import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { segmentMarkdownSectionsV1, segmentMarkdownIdentityV1 } from './markdown-section-segmenter-v1.mjs';

test('keeps fenced headings out of section identity and preserves UTF-8 CRLF byte spans', () => {
  const bytes = Buffer.from('# Résumé\r\n```md\r\n# fake\r\n```\r\n## Repeat\r\nα\r\n## Repeat\r\nβ\r\n');
  const hash = b => createHash('sha256').update(b).digest('hex');
  const segments = segmentMarkdownSectionsV1({ sourceBytes: bytes, sourceRef: 'doc.md', sourceRevision: `sha256:${hash(bytes)}`, workspaceRevision: 'workspace:1' });
  const sections = segments.filter(s => s.kind === 'MARKDOWN_SECTION');
  assert.equal(sections.length, 3);
  assert.deepEqual(sections.map(s => s.headingPath), [['Résumé'], ['Résumé', 'Repeat'], ['Résumé', 'Repeat']]);
  assert.notEqual(segmentMarkdownIdentityV1(sections[1]), segmentMarkdownIdentityV1(sections[2]));
  for (const segment of segments) assert.equal(segment.textChecksum, hash(bytes.subarray(segment.startByte, segment.endByte)));
  assert.equal(segments.filter(s => s.kind === 'FENCED_CODE_EXAMPLE').length, 1);
});
