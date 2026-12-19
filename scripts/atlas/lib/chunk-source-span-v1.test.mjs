import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  spanWithinRecordedLinesV1,
  qualifyChunkLineageRowsV1,
  qualifyChunkSourceSpanV1,
  qualifyNormalizedLineEndingSpanV1,
  verifyChunkSourceSpanReadbackV1,
  verifyNormalizedLineEndingSpanReadbackV1,
  classifySymbolChunkCoverageV1,
} from './chunk-source-span-v1.mjs';

const digest = (value) => `sha256:${createHash('sha256').update(value).digest('hex')}`;

test('checks raw byte descriptors against recorded inclusive line windows', () => {
  const source = Buffer.from('é\r\n🙂 target\r\nend');
  const descriptor = qualifyNormalizedLineEndingSpanV1({ sourceBytes: source, chunkContent: '🙂 target\nend', sourceRef: 'a.ts' });
  assert.equal(descriptor.chunkRecipeRevision, 'crlf_to_lf_v1');
  assert.equal(spanWithinRecordedLinesV1(source, descriptor, 2, 3), true);
  assert.equal(spanWithinRecordedLinesV1(source, descriptor, 1, 2), false);
  assert.equal(spanWithinRecordedLinesV1(source, descriptor, 0, 3), false);
  assert.equal(spanWithinRecordedLinesV1(source, { ...descriptor, endByte: source.length + 1 }, 2, 3), false);
});

test('qualifies exact producer byte offsets after multibyte UTF-8 without admission', () => {
  const source = Buffer.from('π🙂 export function run() {}', 'utf8');
  const content = Buffer.from('export function run() {}', 'utf8');
  const startByte = source.indexOf(content);
  const result = qualifyChunkSourceSpanV1({
    sourceBytes: source,
    chunkContent: content.toString('utf8'),
    sourceRef: 'src/run.ts',
    startByte,
    endByte: startByte + content.length,
  });
  assert.equal(result.status, 'BYTE_MATCH_NOT_ADMITTED');
  assert.equal(result.startByte, startByte);
  assert.equal(result.sourceRevision, digest(source));
  assert.equal(result.sourceSpanDigest, digest(content));
  assert.equal(result.evidenceAdmitted, false);
  assert.equal(result.sourceAuthority, 'NOT_VERIFIED');
});

test('derives only one exact content occurrence', () => {
  const sourceBytes = Buffer.from('prefix unique suffix', 'utf8');
  const result = qualifyChunkSourceSpanV1({ sourceBytes, chunkContent: 'unique', sourceRef: 'a.ts' });
  assert.equal(result.status, 'BYTE_MATCH_NOT_ADMITTED');
  assert.equal(result.method, 'UNIQUE_EXACT_CONTENT_MATCH');
  assert.equal(result.startByte, 7);
});

test('rejects repeated or transformed chunk content', () => {
  const sourceBytes = Buffer.from('same gap same', 'utf8');
  assert.equal(qualifyChunkSourceSpanV1({ sourceBytes, chunkContent: 'same', sourceRef: 'a.ts' }).reason,
    'CHUNK_CONTENT_AMBIGUOUS_IN_SOURCE');
  assert.equal(qualifyChunkSourceSpanV1({ sourceBytes, chunkContent: 'other', sourceRef: 'a.ts' }).reason,
    'CHUNK_CONTENT_NOT_FOUND_IN_SOURCE');
});

test('rejects invalid claims, out-of-range spans, and UTF-8 boundary cuts', () => {
  const sourceBytes = Buffer.from('π value', 'utf8');
  assert.equal(qualifyChunkSourceSpanV1({ sourceBytes, chunkContent: 'value', sourceRef: 'a.ts', startByte: 0 }).reason,
    'CLAIMED_SOURCE_SPAN_INVALID');
  assert.equal(qualifyChunkSourceSpanV1({ sourceBytes, chunkContent: 'value', sourceRef: 'a.ts', startByte: 0, endByte: 1 }).reason,
    'CLAIMED_SOURCE_SPAN_CONTENT_MISMATCH');
  assert.equal(qualifyChunkSourceSpanV1({ sourceBytes, chunkContent: 'π', sourceRef: 'a.ts', startByte: 1, endByte: 3 }).reason,
    'CLAIMED_SOURCE_SPAN_CONTENT_MISMATCH');
  assert.equal(qualifyChunkSourceSpanV1({ sourceBytes: Buffer.from([0xff]), chunkContent: 'x', sourceRef: 'a.ts' }).reason,
    'SOURCE_BYTES_NOT_VALID_UTF8');
});

test('independently verifies descriptor scope, raw bytes, and exact chunk digest', () => {
  const sourceBytes = Buffer.from('first repeated repeated', 'utf8');
  const chunkBytes = Buffer.from('repeated', 'utf8');
  const startByte = sourceBytes.lastIndexOf(chunkBytes);
  const descriptor = qualifyChunkSourceSpanV1({
    sourceBytes, chunkContent: chunkBytes.toString('utf8'), sourceRef: 'src/a.ts',
    startByte, endByte: startByte + chunkBytes.length,
  });
  const input = {
    descriptor, sourceBytes, chunkBytes,
    expectedSourceRef: 'src/a.ts', expectedSourceRevision: digest(sourceBytes),
  };
  assert.equal(verifyChunkSourceSpanReadbackV1(input).verified, true);
  assert.equal(verifyChunkSourceSpanReadbackV1({ ...input, expectedSourceRef: 'src/b.ts' }).reason,
    'SPAN_DESCRIPTOR_SCOPE_INVALID');
  assert.equal(verifyChunkSourceSpanReadbackV1({ ...input, chunkBytes: Buffer.from('altered') }).reason,
    'SPAN_READBACK_CONTENT_MISMATCH');
  assert.equal(verifyChunkSourceSpanReadbackV1({ ...input, descriptor: { ...descriptor, sourceSpanDigest: digest('wrong') } }).reason,
    'SPAN_READBACK_DIGEST_MISMATCH');
});

test('qualifies only unique exact chunk bytes from the expected source revision', () => {
  const sourceBytes = Buffer.from('π\nfunction run() {}\n', 'utf8');
  const sourceRevision = digest(sourceBytes);
  const result = qualifyChunkLineageRowsV1({
    sourceBytes,
    sourceRef: 'src/run.ts',
    sourceRevision,
    chunks: [{ canonicalChunkId: 'chunk:run', content: 'function run() {}', contentVariantCount: 1 }],
  });
  assert.equal(result.status, 'SOURCE_CHUNKS_QUALIFIED_NOT_ADMITTED');
  assert.equal(result.qualifiedChunks[0].sourceRevision, sourceRevision);
  assert.equal(result.qualifiedChunks[0].canonicalAuthority, false);
  assert.equal(result.evidenceAdmitted, false);
});

test('blocks stale source, stale chunk bytes, duplicate identities, and ambiguous stored content', () => {
  const sourceBytes = Buffer.from('function current() {}\n');
  const sourceRevision = digest(sourceBytes);
  const result = qualifyChunkLineageRowsV1({
    sourceBytes,
    sourceRef: 'src/run.ts',
    sourceRevision,
    chunks: [
      { canonicalChunkId: 'chunk:stale', content: 'function historical() {}', contentVariantCount: 1 },
      { canonicalChunkId: 'chunk:ambiguous', content: 'function current() {}', contentVariantCount: 2 },
      { canonicalChunkId: 'chunk:dup', content: 'function current() {}', contentVariantCount: 1 },
      { canonicalChunkId: 'chunk:dup', content: 'function current() {}', contentVariantCount: 1 },
    ],
  });
  assert.equal(result.status, 'PARTIAL_SOURCE_CHUNK_QUALIFICATION_NOT_ADMITTED');
  assert.equal(result.qualifiedChunks.length, 0);
  assert.deepEqual(result.blockedChunks.map((chunk) => chunk.reason), [
    'CHUNK_CONTENT_NOT_FOUND_IN_SOURCE',
    'CHUNK_CONTENT_AMBIGUOUS',
    'CHUNK_ID_MISSING_OR_DUPLICATE',
  ]);
  assert.equal(qualifyChunkLineageRowsV1({
    sourceBytes,
    sourceRef: 'src/run.ts',
    sourceRevision: digest(Buffer.from('other')),
    chunks: [],
  }).reason, 'CHUNK_LINEAGE_SOURCE_REVISION_MISMATCH');
});

test('qualifies and verifies CRLF-to-LF normalized legacy chunks with raw byte offsets and dual digests', () => {
  const source = Buffer.from('header\r\nexport function run() {\r\n  return 42;\r\n}\r\n', 'utf8');
  const chunkContent = 'export function run() {\n  return 42;\n}';
  assert.equal(qualifyChunkSourceSpanV1({ sourceBytes: source, chunkContent, sourceRef: 'src/crlf.ts' }).reason, 'CHUNK_CONTENT_NOT_FOUND_IN_SOURCE');

  const desc = qualifyNormalizedLineEndingSpanV1({ sourceBytes: source, chunkContent, sourceRef: 'src/crlf.ts' });
  assert.equal(desc.status, 'BYTE_MATCH_NOT_ADMITTED');
  assert.equal(desc.method, 'UNIQUE_CRLF_TO_LF_NORMALIZED_MATCH');
  assert.equal(desc.chunkRecipeRevision, 'crlf_to_lf_v1');
  assert.equal(source.subarray(desc.startByte, desc.endByte).toString('utf8'), 'export function run() {\r\n  return 42;\r\n}');

  const rb = verifyNormalizedLineEndingSpanReadbackV1({
    descriptor: desc,
    sourceBytes: source,
    chunkBytes: Buffer.from(chunkContent, 'utf8'),
    expectedSourceRef: 'src/crlf.ts',
    expectedSourceRevision: digest(source),
  });
  assert.equal(rb.verified, true);
  assert.equal(rb.chunkRecipeRevision, 'crlf_to_lf_v1');

  const tampered = verifyNormalizedLineEndingSpanReadbackV1({
    descriptor: { ...desc, endByte: desc.endByte - 1 },
    sourceBytes: source,
    chunkBytes: Buffer.from(chunkContent, 'utf8'),
    expectedSourceRef: 'src/crlf.ts',
    expectedSourceRevision: digest(source),
  });
  assert.equal(tampered.verified, false);
});

// Regression shape of packages/atlas-core/src/packet-reader.ts: a CRLF file, LF-stored
// chunks [0,802) and [702,1502), and a symbol at LF [541,814).
function packetReaderShape() {
  let lf = '';
  for (let i = 0; lf.length < 1600; i++) lf += `const line_${i} = ${i};\n`;
  const raw = Buffer.from(lf.replaceAll('\n', '\r\n'), 'utf8');
  return { lf, raw, chunks: [{ id: 'c0', content: lf.slice(0, 802) }, { id: 'c1', content: lf.slice(702, 1502) }] };
}
const symbolLf = { startByte: 541, endByte: 814, space: 'crlf_to_lf_v1' };

test('coverage: symbol crossing a chunk boundary is verified multi-chunk, not single', () => {
  const { raw, chunks } = packetReaderShape();
  const result = classifySymbolChunkCoverageV1({ sourceBytes: raw, symbolSpan: symbolLf, chunks });
  assert.equal(result.status, 'VERIFIED_MULTI_CHUNK');
  assert.deepEqual(result.members.map((m) => [m.id, m.startByte, m.endByte]), [['c0', 0, 802], ['c1', 702, 1502]]);
  assert.equal(result.evidenceAdmitted, false);
});

test('coverage: raw chunk span compared with an LF symbol span refuses', () => {
  const { raw, chunks } = packetReaderShape();
  const rawEnd = Buffer.from(chunks[0].content.replaceAll('\n', '\r\n')).length;
  const result = classifySymbolChunkCoverageV1({
    sourceBytes: raw, symbolSpan: symbolLf,
    chunks: [{ ...chunks[0], startByte: 0, endByte: rawEnd, space: 'raw' }],
  });
  assert.equal(result.status, 'COORDINATE_SPACE_MISMATCH');
});

test('coverage: undeclared symbol space refuses', () => {
  const { raw, chunks } = packetReaderShape();
  const result = classifySymbolChunkCoverageV1({ sourceBytes: raw, symbolSpan: { startByte: 1, endByte: 2 }, chunks });
  assert.equal(result.status, 'COORDINATE_SPACE_MISMATCH');
});

test('coverage: single-chunk containment', () => {
  const { raw, chunks } = packetReaderShape();
  const result = classifySymbolChunkCoverageV1({
    sourceBytes: raw, symbolSpan: { startByte: 100, endByte: 300, space: 'crlf_to_lf_v1' }, chunks,
  });
  assert.equal(result.status, 'SINGLE_CHUNK');
});

test('coverage: a gap between verified chunks is partial', () => {
  const { lf, raw } = packetReaderShape();
  const result = classifySymbolChunkCoverageV1({
    sourceBytes: raw, symbolSpan: symbolLf,
    chunks: [{ id: 'a', content: lf.slice(0, 600) }, { id: 'b', content: lf.slice(700, 1502) }],
  });
  assert.equal(result.status, 'PARTIAL');
  assert.equal(result.coveredBytes, 59 + 114);
});

test('coverage: chunk bytes absent from the source cannot contribute', () => {
  const { raw } = packetReaderShape();
  const result = classifySymbolChunkCoverageV1({
    sourceBytes: raw, symbolSpan: symbolLf, chunks: [{ id: 'x', content: 'bytes from some other file' }],
  });
  assert.equal(result.status, 'CHUNK_BYTES_NOT_IN_SOURCE');
  assert.equal(result.unverifiedChunks[0].reason, 'CHUNK_CONTENT_NOT_FOUND_IN_SOURCE');
});
