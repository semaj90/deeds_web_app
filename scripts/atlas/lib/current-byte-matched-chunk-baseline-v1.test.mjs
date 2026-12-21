import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { matchCurrentChunkV1 } from './current-byte-matched-chunk-baseline-v1.mjs';

const bytes = Buffer.from('first\nπ symbol\nlast\n');
const digest = createHash('sha256').update(bytes).digest('hex');
const file = { ref: 'src/test.ts', bytes };
const row = { id: 'row', chunk_id: 'chunk', source_revision: `sha256:${digest}`, file_content_hash: digest,
  workspace_revision: null, line_start: 2, line_end: 2, content: 'π symbol' };
const snapshot = `sha256:${'a'.repeat(64)}`;

test('matches exact UTF-8 bytes without granting workspace authority', () => {
  const match = matchCurrentChunkV1(row, file, snapshot);
  assert.equal(match.document.byteStart, 6);
  assert.equal(match.document.byteEnd, 15);
  assert.equal(match.evidence.recordedWorkspaceRevision, null);
});

test('rejects stale revisions, changed text, and incompatible recorded lines', () => {
  assert.equal(matchCurrentChunkV1({ ...row, source_revision: snapshot }, file, snapshot).reason, 'SOURCE_REVISION_MISMATCH');
  assert.equal(matchCurrentChunkV1({ ...row, content: 'absent' }, file, snapshot).reason, 'CHUNK_CONTENT_NOT_FOUND_IN_SOURCE');
  assert.equal(matchCurrentChunkV1({ ...row, line_start: 1, line_end: 1 }, file, snapshot).reason, 'RECORDED_LINES_MISMATCH');
});
