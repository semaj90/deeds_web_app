import { createHash } from 'node:crypto';

const sha256 = (bytes) => `sha256:${createHash('sha256').update(bytes).digest('hex')}`;

function validUtf8(bytes) {
  try {
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    return Buffer.from(text, 'utf8').equals(bytes);
  } catch {
    return false;
  }
}

export function qualifyChunkSourceSpanV1({ sourceBytes, chunkContent, sourceRef, startByte, endByte }) {
  if (!(Buffer.isBuffer(sourceBytes) || sourceBytes instanceof Uint8Array)
    || typeof chunkContent !== 'string' || !chunkContent.length
    || typeof sourceRef !== 'string' || !sourceRef.trim()) {
    return { status: 'BLOCKED', reason: 'SOURCE_OR_CHUNK_IDENTITY_MISSING' };
  }

  const source = Buffer.from(sourceBytes);
  const content = Buffer.from(chunkContent, 'utf8');
  if (!validUtf8(source)) return { status: 'BLOCKED', reason: 'SOURCE_BYTES_NOT_VALID_UTF8' };

  let byteStart;
  let byteEnd;
  let method;
  if (startByte !== undefined || endByte !== undefined) {
    if (!Number.isSafeInteger(startByte) || !Number.isSafeInteger(endByte)
      || startByte < 0 || endByte <= startByte || endByte > source.length) {
      return { status: 'BLOCKED', reason: 'CLAIMED_SOURCE_SPAN_INVALID' };
    }
    byteStart = startByte;
    byteEnd = endByte;
    if (!source.subarray(byteStart, byteEnd).equals(content)) {
      return { status: 'BLOCKED', reason: 'CLAIMED_SOURCE_SPAN_CONTENT_MISMATCH' };
    }
    method = 'EXACT_PRODUCER_BYTE_RANGE';
  } else {
    const first = source.indexOf(content);
    if (first < 0) return { status: 'BLOCKED', reason: 'CHUNK_CONTENT_NOT_FOUND_IN_SOURCE' };
    if (source.indexOf(content, first + 1) >= 0) {
      return { status: 'BLOCKED', reason: 'CHUNK_CONTENT_AMBIGUOUS_IN_SOURCE' };
    }
    byteStart = first;
    byteEnd = first + content.length;
    method = 'UNIQUE_EXACT_CONTENT_MATCH';
  }

  if (!validUtf8(source.subarray(0, byteStart)) || !validUtf8(source.subarray(byteStart, byteEnd))) {
    return { status: 'BLOCKED', reason: 'SOURCE_SPAN_NOT_UTF8_ALIGNED' };
  }

  return {
    status: 'BYTE_MATCH_NOT_ADMITTED',
    sourceRef,
    sourceRevision: sha256(source),
    sourceByteLength: source.length,
    startByte: byteStart,
    endByte: byteEnd,
    sourceSpanDigest: sha256(source.subarray(byteStart, byteEnd)),
    method,
    sourceAuthority: 'NOT_VERIFIED',
    evidenceAdmitted: false,
  };
}

export function verifyChunkSourceSpanReadbackV1({ descriptor, sourceBytes, chunkBytes, expectedSourceRef, expectedSourceRevision }) {
  if (!descriptor || descriptor.status !== 'BYTE_MATCH_NOT_ADMITTED'
    || descriptor.sourceAuthority !== 'NOT_VERIFIED' || descriptor.evidenceAdmitted !== false
    || !['EXACT_PRODUCER_BYTE_RANGE', 'UNIQUE_EXACT_CONTENT_MATCH'].includes(descriptor.method)
    || descriptor.sourceRef !== expectedSourceRef
    || descriptor.sourceRevision !== expectedSourceRevision
    || !(Buffer.isBuffer(sourceBytes) || sourceBytes instanceof Uint8Array)
    || !(Buffer.isBuffer(chunkBytes) || chunkBytes instanceof Uint8Array)) {
    return { verified: false, reason: 'SPAN_DESCRIPTOR_SCOPE_INVALID' };
  }

  const source = Buffer.from(sourceBytes);
  const content = Buffer.from(chunkBytes);
  if (!validUtf8(source) || !validUtf8(content)) return { verified: false, reason: 'SPAN_READBACK_UTF8_INVALID' };
  if (descriptor.sourceByteLength !== source.length || descriptor.sourceRevision !== sha256(source)) {
    return { verified: false, reason: 'SPAN_READBACK_SOURCE_DIGEST_MISMATCH' };
  }
  if (!Number.isSafeInteger(descriptor.startByte) || !Number.isSafeInteger(descriptor.endByte)
    || descriptor.startByte < 0 || descriptor.endByte <= descriptor.startByte || descriptor.endByte > source.length) {
    return { verified: false, reason: 'SPAN_READBACK_OFFSETS_INVALID' };
  }

  const span = source.subarray(descriptor.startByte, descriptor.endByte);
  if (!span.equals(content)) return { verified: false, reason: 'SPAN_READBACK_CONTENT_MISMATCH' };
  if (descriptor.sourceSpanDigest !== sha256(span)) return { verified: false, reason: 'SPAN_READBACK_DIGEST_MISMATCH' };

  return {
    verified: true,
    status: 'BYTE_READBACK_MATCH_NOT_ADMITTED',
    sourceRef: expectedSourceRef,
    sourceRevision: expectedSourceRevision,
    startByte: descriptor.startByte,
    endByte: descriptor.endByte,
    sourceSpanDigest: descriptor.sourceSpanDigest,
    method: descriptor.method,
    sourceAuthority: 'NOT_VERIFIED',
    evidenceAdmitted: false,
  };
}

export function qualifyChunkLineageRowsV1({ sourceBytes, sourceRef, sourceRevision, chunks }) {
  if (!(Buffer.isBuffer(sourceBytes) || sourceBytes instanceof Uint8Array)
    || typeof sourceRef !== 'string' || !sourceRef.trim()
    || typeof sourceRevision !== 'string' || !/^sha256:[a-f0-9]{64}$/i.test(sourceRevision)
    || !Array.isArray(chunks)) {
    return { status: 'BLOCKED', reason: 'CHUNK_LINEAGE_SCOPE_INVALID', qualifiedChunks: [], blockedChunks: [] };
  }

  const source = Buffer.from(sourceBytes);
  const actualSourceRevision = sha256(source);
  if (actualSourceRevision.toLowerCase() !== sourceRevision.toLowerCase()) {
    return { status: 'BLOCKED', reason: 'CHUNK_LINEAGE_SOURCE_REVISION_MISMATCH', qualifiedChunks: [], blockedChunks: [] };
  }

  const frequencies = new Map();
  for (const chunk of chunks) {
    const canonicalChunkId = typeof chunk?.canonicalChunkId === 'string' ? chunk.canonicalChunkId.trim() : '';
    if (canonicalChunkId) frequencies.set(canonicalChunkId, (frequencies.get(canonicalChunkId) ?? 0) + 1);
  }
  const reportedDuplicates = new Set();
  const qualifiedChunks = [];
  const blockedChunks = [];
  for (const chunk of chunks) {
    const canonicalChunkId = typeof chunk?.canonicalChunkId === 'string' ? chunk.canonicalChunkId.trim() : '';
    if (!canonicalChunkId) {
      blockedChunks.push({ canonicalChunkId: null, reason: 'CHUNK_ID_MISSING_OR_DUPLICATE' });
      continue;
    }
    if (frequencies.get(canonicalChunkId) > 1) {
      if (!reportedDuplicates.has(canonicalChunkId)) {
        blockedChunks.push({ canonicalChunkId, reason: 'CHUNK_ID_MISSING_OR_DUPLICATE' });
        reportedDuplicates.add(canonicalChunkId);
      }
      continue;
    }
    if (chunk.contentVariantCount !== 1 || typeof chunk.content !== 'string' || !chunk.content.length) {
      blockedChunks.push({ canonicalChunkId, reason: chunk.contentVariantCount > 1 ? 'CHUNK_CONTENT_AMBIGUOUS' : 'CHUNK_CONTENT_MISSING' });
      continue;
    }
    const span = qualifyChunkSourceSpanV1({ sourceBytes: source, chunkContent: chunk.content, sourceRef, });
    if (span.status !== 'BYTE_MATCH_NOT_ADMITTED' || span.sourceRevision.toLowerCase() !== sourceRevision.toLowerCase()) {
      blockedChunks.push({ canonicalChunkId, reason: span.reason ?? 'CHUNK_SOURCE_SPAN_UNQUALIFIED' });
      continue;
    }
    qualifiedChunks.push({
      canonicalChunkId,
      sourceRef,
      sourceRevision: actualSourceRevision,
      startByte: span.startByte,
      endByte: span.endByte,
      sourceSpanDigest: span.sourceSpanDigest,
      status: 'CHUNK_SOURCE_BYTES_MATCH_NOT_ADMITTED',
      canonicalAuthority: false,
      evidenceAdmitted: false,
    });
  }

  return {
    status: blockedChunks.length === 0 ? 'SOURCE_CHUNKS_QUALIFIED_NOT_ADMITTED' : 'PARTIAL_SOURCE_CHUNK_QUALIFICATION_NOT_ADMITTED',
    sourceRef,
    sourceRevision: actualSourceRevision,
    qualifiedChunks,
    blockedChunks,
    canonicalAuthority: false,
    evidenceAdmitted: false,
  };
}

/**
 * Explicit opt-in qualifier for legacy chunks whose only transformation from raw
 * source bytes is CRLF (\r\n) -> LF (\n) normalization. Maps LF byte offsets back
 * to exact raw-source byte offsets and records both rawSpanSha256 and
 * chunkContentSha256 alongside chunkRecipeRevision: 'crlf_to_lf_v1'.
 */
export function qualifyNormalizedLineEndingSpanV1({ sourceBytes, chunkContent, sourceRef }) {
  const exact = qualifyChunkSourceSpanV1({ sourceBytes, chunkContent, sourceRef });
  if (exact.status === 'BYTE_MATCH_NOT_ADMITTED') {
    return {
      ...exact,
      rawSpanSha256: exact.sourceSpanDigest,
      chunkContentSha256: exact.sourceSpanDigest,
      chunkRecipeRevision: 'exact_raw_bytes_v1',
    };
  }
  if (exact.reason !== 'CHUNK_CONTENT_NOT_FOUND_IN_SOURCE' || chunkContent.includes('\r')) {
    return exact;
  }

  const source = Buffer.from(sourceBytes);
  const lfChars = [];
  const rawIndexForLf = [];
  for (let i = 0; i < source.length; i++) {
    if (source[i] === 0x0d && i + 1 < source.length && source[i + 1] === 0x0a) {
      continue;
    }
    lfChars.push(source[i]);
    rawIndexForLf.push(i);
  }
  const lfSource = Buffer.from(lfChars);
  const content = Buffer.from(chunkContent, 'utf8');
  const first = lfSource.indexOf(content);
  if (first < 0) return { status: 'BLOCKED', reason: 'CHUNK_CONTENT_NOT_FOUND_IN_SOURCE' };
  if (lfSource.indexOf(content, first + 1) >= 0) {
    return { status: 'BLOCKED', reason: 'CHUNK_CONTENT_AMBIGUOUS_IN_SOURCE' };
  }

  const rawStart = rawIndexForLf[first];
  const lastLfIdx = first + content.length - 1;
  const rawEnd = rawIndexForLf[lastLfIdx] + 1;
  if (!validUtf8(source.subarray(0, rawStart)) || !validUtf8(source.subarray(rawStart, rawEnd))) {
    return { status: 'BLOCKED', reason: 'SOURCE_SPAN_NOT_UTF8_ALIGNED' };
  }

  const rawSpan = source.subarray(rawStart, rawEnd);
  return {
    status: 'BYTE_MATCH_NOT_ADMITTED',
    sourceRef,
    sourceRevision: sha256(source),
    sourceByteLength: source.length,
    startByte: rawStart,
    endByte: rawEnd,
    sourceSpanDigest: sha256(rawSpan),
    rawSpanSha256: sha256(rawSpan),
    chunkContentSha256: sha256(content),
    chunkRecipeRevision: 'crlf_to_lf_v1',
    method: 'UNIQUE_CRLF_TO_LF_NORMALIZED_MATCH',
    sourceAuthority: 'NOT_VERIFIED',
    evidenceAdmitted: false,
  };
}

/** Check the raw descriptor against the producer's inclusive one-based line window. */
export function spanWithinRecordedLinesV1(sourceBytes, descriptor, startLine, endLine) {
  if (!(sourceBytes instanceof Uint8Array) || descriptor?.status !== 'BYTE_MATCH_NOT_ADMITTED'
    || !Number.isSafeInteger(startLine) || !Number.isSafeInteger(endLine) || startLine < 1 || endLine < startLine
    || !Number.isSafeInteger(descriptor.startByte) || !Number.isSafeInteger(descriptor.endByte)
    || descriptor.startByte < 0 || descriptor.endByte <= descriptor.startByte || descriptor.endByte > sourceBytes.length) return false;
  let line = 1;
  let start = startLine === 1 ? 0 : -1;
  for (let i = 0; i < sourceBytes.length; i++) {
    if (sourceBytes[i] !== 10) continue;
    if (line === endLine) return start >= 0 && descriptor.startByte >= start && descriptor.endByte <= i + 1;
    line++;
    if (line === startLine) start = i + 1;
  }
  return line === endLine && start >= 0 && descriptor.startByte >= start && descriptor.endByte <= sourceBytes.length;
}

export function verifyNormalizedLineEndingSpanReadbackV1({ descriptor, sourceBytes, chunkBytes, expectedSourceRef, expectedSourceRevision }) {
  if (!descriptor || descriptor.status !== 'BYTE_MATCH_NOT_ADMITTED'
    || descriptor.sourceAuthority !== 'NOT_VERIFIED' || descriptor.evidenceAdmitted !== false
    || !['EXACT_PRODUCER_BYTE_RANGE', 'UNIQUE_EXACT_CONTENT_MATCH', 'UNIQUE_CRLF_TO_LF_NORMALIZED_MATCH'].includes(descriptor.method)
    || descriptor.sourceRef !== expectedSourceRef
    || descriptor.sourceRevision !== expectedSourceRevision
    || !(Buffer.isBuffer(sourceBytes) || sourceBytes instanceof Uint8Array)
    || !(Buffer.isBuffer(chunkBytes) || chunkBytes instanceof Uint8Array)) {
    return { verified: false, reason: 'SPAN_DESCRIPTOR_SCOPE_INVALID' };
  }
  if (descriptor.method !== 'UNIQUE_CRLF_TO_LF_NORMALIZED_MATCH') {
    return verifyChunkSourceSpanReadbackV1({ descriptor, sourceBytes, chunkBytes, expectedSourceRef, expectedSourceRevision });
  }
  const source = Buffer.from(sourceBytes);
  const content = Buffer.from(chunkBytes);
  if (!validUtf8(source) || !validUtf8(content)) return { verified: false, reason: 'SPAN_READBACK_UTF8_INVALID' };
  if (descriptor.sourceByteLength !== source.length || descriptor.sourceRevision !== sha256(source)) {
    return { verified: false, reason: 'SPAN_READBACK_SOURCE_DIGEST_MISMATCH' };
  }
  if (!Number.isSafeInteger(descriptor.startByte) || !Number.isSafeInteger(descriptor.endByte)
    || descriptor.startByte < 0 || descriptor.endByte <= descriptor.startByte || descriptor.endByte > source.length) {
    return { verified: false, reason: 'SPAN_READBACK_OFFSETS_INVALID' };
  }
  const rawSpan = source.subarray(descriptor.startByte, descriptor.endByte);
  const normalizedRawSpan = Buffer.from(rawSpan.toString('utf8').replaceAll('\r\n', '\n'), 'utf8');
  if (!normalizedRawSpan.equals(content)) return { verified: false, reason: 'SPAN_READBACK_NORMALIZED_CONTENT_MISMATCH' };
  if (descriptor.sourceSpanDigest !== sha256(rawSpan) || descriptor.chunkContentSha256 !== sha256(content)) {
    return { verified: false, reason: 'SPAN_READBACK_DIGEST_MISMATCH' };
  }
  return {
    verified: true,
    status: 'BYTE_READBACK_MATCH_NOT_ADMITTED',
    sourceRef: expectedSourceRef,
    sourceRevision: expectedSourceRevision,
    startByte: descriptor.startByte,
    endByte: descriptor.endByte,
    sourceSpanDigest: descriptor.sourceSpanDigest,
    chunkContentSha256: descriptor.chunkContentSha256,
    chunkRecipeRevision: descriptor.chunkRecipeRevision,
    method: descriptor.method,
    sourceAuthority: 'NOT_VERIFIED',
    evidenceAdmitted: false,
  };
}

const COORDINATE_SPACES_V1 = new Set(['raw', 'crlf_to_lf_v1']);

function bytesInCoordinateSpaceV1(source, space) {
  if (space === 'raw') return source;
  const out = Buffer.allocUnsafe(source.length);
  let n = 0;
  for (let i = 0; i < source.length; i++) {
    if (source[i] === 0x0d && source[i + 1] === 0x0a) continue;
    out[n++] = source[i];
  }
  return out.subarray(0, n);
}

/**
 * Classifies how a symbol byte span is covered by stored chunks. Every offset is
 * interpreted in one declared coordinate space; a span from another space refuses
 * instead of being compared. Chunks without offsets are located by unique content
 * match. Only chunks whose bytes are verified in the source can contribute.
 */
export function classifySymbolChunkCoverageV1({ sourceBytes, symbolSpan, chunks }) {
  const base = { sourceAuthority: 'NOT_VERIFIED', evidenceAdmitted: false };
  if (!(Buffer.isBuffer(sourceBytes) || sourceBytes instanceof Uint8Array)
    || !Array.isArray(chunks) || !symbolSpan) {
    return { ...base, status: 'BLOCKED', reason: 'COVERAGE_SCOPE_INVALID' };
  }
  const space = symbolSpan.space;
  if (!COORDINATE_SPACES_V1.has(space)) {
    return { ...base, status: 'COORDINATE_SPACE_MISMATCH', reason: 'SYMBOL_SPACE_UNDECLARED' };
  }
  for (const chunk of chunks) {
    const hasOffsets = chunk?.startByte !== undefined || chunk?.endByte !== undefined;
    if ((hasOffsets || chunk?.space !== undefined) && chunk.space !== space) {
      return { ...base, status: 'COORDINATE_SPACE_MISMATCH', reason: 'CHUNK_SPACE_DIFFERS_FROM_SYMBOL', chunkId: chunk.id ?? null };
    }
  }

  const source = Buffer.from(sourceBytes);
  if (!validUtf8(source)) return { ...base, status: 'BLOCKED', reason: 'SOURCE_BYTES_NOT_VALID_UTF8' };
  const bytes = bytesInCoordinateSpaceV1(source, space);
  const { startByte, endByte } = symbolSpan;
  if (!Number.isSafeInteger(startByte) || !Number.isSafeInteger(endByte)
    || startByte < 0 || endByte <= startByte || endByte > bytes.length) {
    return { ...base, status: 'BLOCKED', reason: 'SYMBOL_SPAN_INVALID' };
  }

  const located = [];
  const unverified = [];
  for (const chunk of chunks) {
    const id = chunk?.id ?? null;
    const content = typeof chunk?.content === 'string' ? Buffer.from(chunk.content, 'utf8') : null;
    if (!content?.length) {
      unverified.push({ id, reason: 'CHUNK_CONTENT_MISSING' });
    } else if (chunk.startByte !== undefined || chunk.endByte !== undefined) {
      const ok = Number.isSafeInteger(chunk.startByte) && Number.isSafeInteger(chunk.endByte)
        && chunk.startByte >= 0 && chunk.endByte <= bytes.length
        && bytes.subarray(chunk.startByte, chunk.endByte).equals(content);
      if (ok) located.push({ id, startByte: chunk.startByte, endByte: chunk.endByte });
      else unverified.push({ id, reason: 'CLAIMED_SOURCE_SPAN_CONTENT_MISMATCH' });
    } else {
      const first = bytes.indexOf(content);
      if (first < 0) unverified.push({ id, reason: 'CHUNK_CONTENT_NOT_FOUND_IN_SOURCE' });
      else if (bytes.indexOf(content, first + 1) >= 0) unverified.push({ id, reason: 'CHUNK_CONTENT_AMBIGUOUS_IN_SOURCE' });
      else located.push({ id, startByte: first, endByte: first + content.length });
    }
  }

  located.sort((a, b) => a.startByte - b.startByte || b.endByte - a.endByte);
  const result = {
    ...base,
    space,
    sourceRevision: sha256(source),
    symbolSpan: { startByte, endByte },
    symbolSpanDigest: sha256(bytes.subarray(startByte, endByte)),
    unverifiedChunks: unverified,
  };
  const single = located.find((c) => c.startByte <= startByte && endByte <= c.endByte);
  if (single) return { ...result, status: 'SINGLE_CHUNK', members: [single], coveredBytes: endByte - startByte };

  const overlapping = located.filter((c) => c.startByte < endByte && startByte < c.endByte);
  const members = [];
  let cursor = startByte;
  while (cursor < endByte) {
    let best = null;
    for (const c of overlapping) {
      if (c.startByte <= cursor && c.endByte > cursor && (!best || c.endByte > best.endByte)) best = c;
    }
    if (!best) break;
    members.push(best);
    cursor = best.endByte;
  }
  if (cursor >= endByte) return { ...result, status: 'VERIFIED_MULTI_CHUNK', members, coveredBytes: endByte - startByte };

  if (overlapping.length === 0 && unverified.some((c) => c.reason === 'CHUNK_CONTENT_NOT_FOUND_IN_SOURCE')) {
    return { ...result, status: 'CHUNK_BYTES_NOT_IN_SOURCE', members: [], coveredBytes: 0 };
  }
  let covered = 0;
  let reach = startByte;
  for (const c of overlapping) {
    const from = Math.max(c.startByte, reach);
    const to = Math.min(c.endByte, endByte);
    if (to > from) { covered += to - from; reach = to; }
  }
  return { ...result, status: 'PARTIAL', members: overlapping, coveredBytes: covered };
}
