import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readPinnedGoBm25ResponseV1 } from './pinned-go-bm25-response-v1.mjs';

test('rejects a pinned response from a different query', () => {
  const bytes = Buffer.from(JSON.stringify({ query_checksum: 'sha256:' + hash('court datasets'),
    results: [{ source_ref: 'src/a.ts', source_revision: 'sha256:' + 'a'.repeat(64), workspace_revision: 'sha256:' + 'b'.repeat(64) }] }));
  assert.equal(readPinnedGoBm25ResponseV1(bytes, hash(bytes), 'court datasets').response.results.length, 1);
  assert.throws(() => readPinnedGoBm25ResponseV1(bytes, hash(bytes), 'other query'), /QUERY_MISMATCH/);
});

const d = c => 'sha256:' + c.repeat(64);
const row = { source_ref: 'src/a.ts', source_revision: d('a'), workspace_revision: d('b') };
const encode = results => Buffer.from(JSON.stringify({ results }));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');

test('pins bytes and requires one consistent workspace and source revision per path', () => {
  const bytes = encode([row, { ...row, source_ref: 'src/b.ts', source_revision: d('c') }]);
  const result = readPinnedGoBm25ResponseV1(bytes, hash(bytes));
  assert.equal(result.workspaceRevision, d('b'));
  assert.equal(result.sourceRevisionByRef['src/b.ts'], d('c'));
  assert.throws(() => readPinnedGoBm25ResponseV1(bytes, '0'.repeat(64)), /DIGEST_MISMATCH/);
  for (const rows of [[row, { ...row, workspace_revision: d('c') }],
    [row, { ...row, source_revision: d('c') }]]) {
    const conflicting = encode(rows);
    assert.throws(() => readPinnedGoBm25ResponseV1(conflicting, hash(conflicting)), /SCOPE_CONFLICT/);
  }
  const empty = encode([]);
  assert.throws(() => readPinnedGoBm25ResponseV1(empty, hash(empty)), /SCOPE_MISSING/);
});
