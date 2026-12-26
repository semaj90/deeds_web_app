import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import {
  buildChunkExtractionRecipeRevisionV1,
  buildChunkProvenanceMetadataV1,
  planChunkProvenanceRefreshV1,
} from './chunk-provenance-metadata-v1.mjs';
import { qualifyChunkSourceSpanV1 } from './chunk-source-span-v1.mjs';

const digest = `sha256:${'a'.repeat(64)}`;

test('recipe revision is stable, input-order independent, and changes with source bytes', () => {
  const first = { sourceRef: 'scripts/index.mjs', bytes: Buffer.from('recipe') };
  const second = { sourceRef: 'scripts/chunker.mjs', bytes: Buffer.from('chunker') };
  const revision = buildChunkExtractionRecipeRevisionV1([first, second]);
  assert.match(revision, /^sha256:[0-9a-f]{64}$/);
  assert.equal(buildChunkExtractionRecipeRevisionV1([second, first]), revision);
  assert.notEqual(buildChunkExtractionRecipeRevisionV1([first, { ...second, bytes: Buffer.from('changed') }]), revision);
});

test('recipe revision refuses missing, empty, and duplicate sources', () => {
  assert.throws(() => buildChunkExtractionRecipeRevisionV1([]), /RECIPE_SOURCES_REQUIRED/);
  assert.throws(() => buildChunkExtractionRecipeRevisionV1([{ sourceRef: 'x', bytes: Buffer.alloc(0) }]), /RECIPE_SOURCE_INVALID/);
  const source = { sourceRef: 'x', bytes: Buffer.from('x') };
  assert.throws(() => buildChunkExtractionRecipeRevisionV1([source, source]), /RECIPE_SOURCE_DUPLICATE/);
});

test('exact producer span is retained as a non-admitted diagnostic with recipe and tokenizer status', () => {
  const sourceBytes = Buffer.from('lead\r\nconst x = "é";\r\ntrail\r\n', 'utf8');
  const chunkContent = 'const x = "é";';
  const startByte = sourceBytes.indexOf(Buffer.from(chunkContent, 'utf8'));
  const span = qualifyChunkSourceSpanV1({ sourceBytes, chunkContent, sourceRef: 'src/x.ts', startByte,
    endByte: startByte + Buffer.byteLength(chunkContent, 'utf8') });
  const metadata = buildChunkProvenanceMetadataV1({ sourceSpan: span, extractionRecipeRevision: digest });
  assert.deepEqual(metadata.source_span, span);
  assert.equal(metadata.source_span.sourceAuthority, 'NOT_VERIFIED');
  assert.equal(metadata.source_span.evidenceAdmitted, false);
  assert.equal(metadata.extraction_recipe_revision, digest);
  assert.equal(metadata.tokenizer_revision, null);
  assert.equal(metadata.tokenizer_status, 'NOT_USED_CHARACTER_CHUNKING');
});

test('blocked span remains null and never gains source authority from metadata assembly', () => {
  const metadata = buildChunkProvenanceMetadataV1({ sourceSpan: { status: 'BLOCKED', reason: 'AMBIGUOUS' },
    extractionRecipeRevision: digest });
  assert.equal(metadata.source_span, null);
  assert.equal(metadata.extraction_recipe_revision, digest);
  assert.equal(metadata.tokenizer_status, 'NOT_USED_CHARACTER_CHUNKING');
});

test('metadata refresh plan is read-only and requires exact row, file, revision, and span identity', () => {
  const sourceBytes = Buffer.from('before\nconst stable = 1;\nafter\n', 'utf8');
  const chunkContent = 'const stable = 1;';
  const startByte = sourceBytes.indexOf(Buffer.from(chunkContent));
  const fileHash = createHashForTest(sourceBytes);
  const sourceRevision = `sha256:${fileHash}`;
  const workspaceRevision = `sha256:${'c'.repeat(64)}`;
  const expected = {
    qdrant_id: 'chunk-1',
    relative_path: 'src/a.ts',
    content: chunkContent,
    content_hash: `sha256:${'d'.repeat(64)}`,
    file_hash: fileHash,
    source_revision: sourceRevision,
    workspace_revision: workspaceRevision,
    metadata: buildChunkProvenanceMetadataV1({
      sourceSpan: qualifyChunkSourceSpanV1({ sourceBytes, chunkContent, sourceRef: 'src/a.ts',
        sourceRevision, startByte, endByte: startByte + Buffer.byteLength(chunkContent) }),
      extractionRecipeRevision: digest,
    }),
  };
  const stored = {
    qdrant_id: expected.qdrant_id,
    content: expected.content,
    content_hash: expected.content_hash,
    file_content_hash: expected.file_hash,
    source_revision: sourceRevision,
    workspace_revision: workspaceRevision,
    metadata: { source_span: null },
  };

  const [proposal] = planChunkProvenanceRefreshV1([expected], [stored]);
  assert.equal(proposal.status, 'REFRESH_ELIGIBLE');
  assert.equal(proposal.patch.source_span.evidenceAdmitted, false);
  assert.equal(proposal.canonicalAuthority, false);
  assert.equal(proposal.writesPerformed, false);

  const cases = [
    [{ ...stored, content: 'changed' }, 'CHUNK_CONTENT_MISMATCH'],
    [{ ...stored, file_content_hash: `sha256:${'f'.repeat(64)}` }, 'SOURCE_BYTES_MISMATCH'],
    [{ ...stored, source_revision: `sha256:${'a'.repeat(64)}` }, 'SOURCE_REVISION_MISMATCH'],
    [{ ...stored, workspace_revision: null }, 'WORKSPACE_REVISION_MISMATCH'],
    [{ ...stored, metadata: { source_span: { ...expected.metadata.source_span, startByte: 0 } } }, 'STORED_SPAN_CONFLICT'],
    [{ ...stored, metadata: { extraction_recipe_revision: `sha256:${'f'.repeat(64)}` } }, 'RECIPE_REVISION_CONFLICT'],
  ];
  for (const [row, status] of cases) {
    assert.equal(planChunkProvenanceRefreshV1([expected], [row])[0].status, status);
  }
  assert.equal(planChunkProvenanceRefreshV1([expected, expected], [stored])[0].status, 'AMBIGUOUS_IDENTITY');
});

function createHashForTest(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

test('indexer persists provenance in the existing metadata JSONB owner without new columns', () => {
  const source = readFileSync(new URL('../index-full-repo-for-search.mjs', import.meta.url), 'utf8');
  assert.match(source, /buildChunkExtractionRecipeRevisionV1\(/);
  assert.match(source, /buildChunkProvenanceMetadataV1\(/);
  assert.match(source, /source_ref:\s*relPath,\s*\.\.\.buildChunkProvenanceMetadataV1\(/);
  assert.match(source, /metadata\s*= EXCLUDED\.metadata/);
  assert.match(source, /tokenizerRevision:\s*null/);
  assert.doesNotMatch(source, /INSERT INTO codebase_chunk_index\s*\([^)]*byte_start/s);
});
