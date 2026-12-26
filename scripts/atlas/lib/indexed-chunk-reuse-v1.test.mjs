import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isChunkTextInFileV1, classifyIndexedChunkReuseV1, resolveReusableIndexedChunkIdsV1 } from './indexed-chunk-reuse-v1.mjs';
import { qualifyChunkSourceSpanV1 } from './chunk-source-span-v1.mjs';

const expected = (id, content = 'content-a', file = 'file-a') => ({
  qdrant_id: id,
  content_hash: content,
  file_hash: file,
});
const stored = (id, content = 'content-a', file = 'file-a') => ({
  qdrant_id: id,
  content_hash: content,
  file_content_hash: file,
});

test('reuses only exact chunk and whole-file hash matches', () => {
  assert.deepEqual(
    [...resolveReusableIndexedChunkIdsV1([expected('same')], [stored('same')])],
    ['same'],
  );
});

test('reindexes the same projection ID when chunk content changes', () => {
  assert.equal(resolveReusableIndexedChunkIdsV1([expected('same', 'new')], [stored('same')]).size, 0);
});

test('reindexes unchanged chunks when source file revision changes', () => {
  assert.equal(resolveReusableIndexedChunkIdsV1([expected('same', 'content-a', 'file-b')], [stored('same')]).size, 0);
});

test('reindexes an exact chunk when its verified diagnostic span is missing or stale', () => {
  const span = {
    status: 'BYTE_MATCH_NOT_ADMITTED',
    sourceRef: 'src/a.ts',
    sourceRevision: 'sha256:source',
    startByte: 4,
    endByte: 12,
    spanSha256: 'sha256:span',
  };
  const chunk = { ...expected('same'), metadata: { source_span: span } };
  assert.equal(resolveReusableIndexedChunkIdsV1([chunk], [stored('same')]).size, 0);
  assert.deepEqual(
    [...resolveReusableIndexedChunkIdsV1([chunk], [{ ...stored('same'), metadata: { source_span: span } }])],
    ['same'],
  );
});

test('reuses a producer span with sourceSpanDigest after exact span equality', () => {
  const sourceBytes = Buffer.from('header\r\nconst label = "café";\r\nfooter\r\n', 'utf8');
  const chunkContent = 'const label = "café";';
  const startByte = sourceBytes.indexOf(Buffer.from(chunkContent, 'utf8'));
  const sourceSpan = qualifyChunkSourceSpanV1({
    sourceBytes,
    chunkContent,
    sourceRef: 'src/label.ts',
    startByte,
    endByte: startByte + Buffer.byteLength(chunkContent, 'utf8'),
  });
  assert.equal(sourceSpan.status, 'BYTE_MATCH_NOT_ADMITTED');
  assert.equal(sourceSpan.sourceAuthority, 'NOT_VERIFIED');
  assert.equal(sourceSpan.evidenceAdmitted, false);
  const chunk = { ...expected('span'), source_revision: sourceSpan.sourceRevision, metadata: { source_span: sourceSpan } };
  assert.equal(classifyIndexedChunkReuseV1([chunk], [{
    ...stored('span'), source_revision: sourceSpan.sourceRevision, metadata: { source_span: sourceSpan },
  }])[0].status, 'EXACT_MATCH');
  assert.equal(classifyIndexedChunkReuseV1([chunk], [{
    ...stored('span'), source_revision: sourceSpan.sourceRevision,
    metadata: { source_span: { ...sourceSpan, sourceSpanDigest: `sha256:${'0'.repeat(64)}` } },
  }])[0].status, 'SOURCE_SPAN_METADATA_MISMATCH');
});

test('ambiguous duplicate stored or expected identities are never reusable', () => {
  assert.equal(resolveReusableIndexedChunkIdsV1([expected('same')], [stored('same'), stored('same')]).size, 0);
  assert.equal(resolveReusableIndexedChunkIdsV1([expected('same'), expected('same')], [stored('same')]).size, 0);
});

test('missing hash fields and missing stored rows are never reusable', () => {
  assert.equal(resolveReusableIndexedChunkIdsV1([{ ...expected('same'), file_hash: null }], [stored('same')]).size, 0);
  assert.equal(resolveReusableIndexedChunkIdsV1([expected('missing')], []).size, 0);
});

test('reports deterministic non-reuse reasons without exposing chunk contents', () => {
  const cases = [
    [expected('missing'), [], 'STORED_ROW_MISSING'],
    [expected('changed', 'expected'), [stored('changed', 'stored')], 'CHUNK_CONTENT_HASH_MISMATCH'],
    [expected('file-changed', 'content-a', 'expected-file'), [stored('file-changed')], 'SOURCE_FILE_HASH_MISMATCH'],
    [{ ...expected('no-hash'), content_hash: null }, [stored('no-hash')], 'EXPECTED_HASH_UNAVAILABLE'],
  ];
  for (const [chunk, rows, status] of cases) {
    assert.deepEqual(classifyIndexedChunkReuseV1([chunk], rows), [{
      qdrant_id: chunk.qdrant_id,
      status,
      reusable: false,
    }]);
  }
});

test('unchanged hashes cannot hide absent or stale row revisions', () => {
  const sourceRevision = `sha256:${'a'.repeat(64)}`;
  const workspaceRevision = `sha256:${'b'.repeat(64)}`;
  const chunk = { ...expected('same'), source_revision: sourceRevision, workspace_revision: workspaceRevision };
  for (const source of [undefined, null, 'old-source']) {
    const result = classifyIndexedChunkReuseV1([chunk], [{ ...stored('same'), source_revision: source }]);
    assert.equal(result[0].status, 'SOURCE_REVISION_MISMATCH');
    assert.equal(result[0].reusable, false);
  }
  for (const workspace of [undefined, null, 'old-workspace']) {
    const result = classifyIndexedChunkReuseV1([chunk], [{
      ...stored('same'), source_revision: sourceRevision, workspace_revision: workspace,
    }]);
    assert.equal(result[0].status, 'WORKSPACE_REVISION_MISMATCH');
    assert.equal(result[0].reusable, false);
  }
  assert.equal(classifyIndexedChunkReuseV1([chunk], [{
    ...stored('same'), source_revision: sourceRevision, workspace_revision: workspaceRevision,
  }])[0].reusable, true);
});

test('projection IDs cannot qualify as canonical packet keys through a hash-only skip', () => {
  const result = classifyIndexedChunkReuseV1([expected('same')], [{
    ...stored('same'), metadata: { packet_key: 'same' },
  }]);
  assert.equal(result[0].status, 'PROJECTION_ID_MISLABELED_AS_PACKET_KEY');
  assert.equal(result[0].reusable, false);
});

test('the existing index writer reads row revisions and keeps unresolved packet identity null', () => {
  const source = readFileSync(new URL('../index-full-repo-for-search.mjs', import.meta.url), 'utf8');
  assert.match(source, /SELECT qdrant_id, content_hash, file_content_hash, source_revision, workspace_revision, metadata/);
  assert.doesNotMatch(source, /packet_key:\s*(?:qdrantId|chunk\.qdrant_id)/);
  assert.match(source, /packet_key:\s*null,\s*qdrant_id:\s*qdrantId/);
  assert.match(source, /packet_key:\s*null,\s*qdrant_id:\s*chunk\.qdrant_id/);
  assert.match(source, /metadata\s*= EXCLUDED\.metadata \|\| CASE/);
  assert.match(source, /jsonb_build_object\('packet_key', codebase_chunk_index\.metadata->'packet_key'\)/);
});

test('EG2-owned rows conflict only when the stored text differs', async () => {
  const { findEg2ContentConflictIdsV1 } = await import('./indexed-chunk-reuse-v1.mjs');
  const { strict } = await import('node:assert');
  const incoming = [
    { qdrant_id: 'a', content: 'new text' },
    { qdrant_id: 'b', content: 'same text' },
    { qdrant_id: 'c', content: 'new text' },
    { qdrant_id: 'd', content: 'line\n' },
  ];
  const stored = [
    { qdrant_id: 'a', content: 'old text', has_eg2_vector: true },
    { qdrant_id: 'b', content: 'same text', has_eg2_vector: true },
    { qdrant_id: 'c', content: 'old text', has_eg2_vector: false },
    { qdrant_id: 'd', content: 'line\r\n', has_eg2_vector: true },
    { qdrant_id: 'unrelated', content: 'old text', has_eg2_vector: true },
  ];
  strict.deepEqual(findEg2ContentConflictIdsV1(incoming, stored), ['a', 'd']);
});

test('lexical insert-only plans only missing rows of a file whose stored chunks still match', async () => {
  const { planLexicalInsertOnlyV1 } = await import('./indexed-chunk-reuse-v1.mjs');
  const chunk = (id, content) => ({ qdrant_id: id, content, file_hash: 'file-a' });
  const row = (id, content, file = 'file-a') => ({ qdrant_id: id, content, file_content_hash: file });
  const chunks = [chunk('a', 'head'), chunk('b', 'middle'), chunk('c', 'tail')];
  const plan = (rows, input = chunks) => {
    const { status, insert } = planLexicalInsertOnlyV1(input, rows);
    return [status, insert.map((c) => c.qdrant_id)];
  };

  assert.deepEqual(plan([]), ['NEW_FILE', ['a', 'b', 'c']]);
  assert.deepEqual(plan([row('a', 'head'), row('b', 'middle')]), ['MISSING_CHUNKS', ['c']]);
  assert.deepEqual(plan([row('a', 'head', null), row('b', 'middle', null)]), ['MISSING_CHUNKS', ['c']]);
  assert.deepEqual(plan([row('a', 'head'), row('b', 'middle'), row('c', 'tail')]), ['NOTHING_MISSING', []]);
  // stored text differs: never mix two revisions of one file
  assert.deepEqual(plan([row('a', 'head'), row('b', 'older text')]), ['CHANGED_ON_DISK', []]);
  // head text identical but the file changed further down
  assert.deepEqual(plan([row('a', 'head', 'file-old'), row('b', 'middle', 'file-old')]), ['CHANGED_ON_DISK', []]);
  assert.deepEqual(plan([], [chunk('a', 'head'), chunk('a', 'again')]), ['AMBIGUOUS_IDENTITY', []]);
  assert.deepEqual(plan([], []), ['NOTHING_MISSING', []]);
});

test('a changed file gets chunk ids qualified by its source revision', async () => {
  const { qualifyChunksBySourceRevisionV1, planLexicalInsertOnlyV1 } = await import('./indexed-chunk-reuse-v1.mjs');
  const revA = `sha256:${'a'.repeat(64)}`;
  const revB = `sha256:${'b'.repeat(64)}`;
  const chunk = (idx, rev, path = 'src/x.ts') => ({
    qdrant_id: `base-${idx}`,
    chunk_id: `fullrepo:${path}:${idx}`,
    relative_path: path,
    content: `text ${idx}`,
    file_hash: rev.slice(7),
    source_revision: rev,
    metadata: { qdrant_id: `base-${idx}`, source_ref: path },
  });
  const ids = (rev, path) => qualifyChunksBySourceRevisionV1([chunk(0, rev, path), chunk(1, rev, path)]).map((c) => c.qdrant_id);

  const input = [chunk(0, revA), chunk(1, revA)];
  const out = qualifyChunksBySourceRevisionV1(input);
  assert.equal(out[1].chunk_id, `fullrepo:src/x.ts@${revA}:1`);
  assert.match(out[1].qdrant_id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(out[1].metadata.qdrant_id, out[1].qdrant_id);
  assert.equal(input[1].qdrant_id, 'base-1', 'input is not mutated');
  assert.equal(input[1].metadata.qdrant_id, 'base-1');

  assert.deepEqual(ids(revA), ids(revA), 'same bytes, same ids');
  assert.equal(new Set([...ids(revA), ...ids(revB), ...ids(revA, 'src/y.ts')]).size, 6);

  assert.equal(planLexicalInsertOnlyV1(out, []).status, 'NEW_FILE');
  const rows = out.map((c) => ({ qdrant_id: c.qdrant_id, content: c.content, file_content_hash: c.file_hash }));
  assert.equal(planLexicalInsertOnlyV1(out, rows).status, 'NOTHING_MISSING', 'a rerun inserts nothing');

  assert.throws(() => qualifyChunksBySourceRevisionV1([{ ...chunk(0, revA), source_revision: null }]), /SOURCE_REVISION_REQUIRED/);
});

test('a run without an admitted workspace revision keeps the binding only for unchanged source bytes', async () => {
  const { WORKSPACE_REVISION_ON_CONFLICT_SQL: sql } = await import('./indexed-chunk-reuse-v1.mjs');
  const { readFileSync } = await import('node:fs');
  assert.match(sql, /EXCLUDED\.workspace_revision IS NULL/);
  assert.match(sql, /EXCLUDED\.source_revision IS NOT NULL/);
  assert.match(sql, /codebase_chunk_index\.source_revision = EXCLUDED\.source_revision/);
  const writer = readFileSync(new URL('../index-full-repo-for-search.mjs', import.meta.url), 'utf8');
  assert.match(writer, /workspace_revision = \$\{WORKSPACE_REVISION_ON_CONFLICT_SQL\},/);
  assert.doesNotMatch(writer, /workspace_revision = EXCLUDED\.workspace_revision/);
});

test('chunk text must be present in the hashed file', () => {
  const file = '\uFEFFconst a = 1;\r\nif (isMain) run();\r\n';
  assert.equal(isChunkTextInFileV1(file, 'const a = 1;\nif (isMain) run();'), true);
  assert.equal(isChunkTextInFileV1(file, 'if (import.meta.url) run();'), false);
  assert.equal(isChunkTextInFileV1(file, '   '), false);
  assert.equal(isChunkTextInFileV1(file, null), false);
});
