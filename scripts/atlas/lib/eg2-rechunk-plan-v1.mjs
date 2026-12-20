// Replacement chunks for sources whose stored chunk text cannot be tied to source bytes.
// Every planned chunk is an exact UTF-8 slice of the source file, and its identity includes the
// source revision and byte range, so it never reuses the `fullrepo:<path>:<index>` id of an
// existing row (which may own an EG2 vector). Pure: no database, filesystem or network access.
import { createHash } from 'node:crypto';

import { qualifyChunkSourceSpanV1 } from './chunk-source-span-v1.mjs';
import { chunkTextAtUtf8BoundariesV1 } from './source-span-aware-chunk-metadata-v1.mjs';

const hex = (value) => createHash('sha256').update(value).digest('hex');

export function replacementQdrantIdV1({ sourceRef, sourceRevision, startByte, endByte }) {
  const h = hex(`fullrepo-span:v2\0${sourceRef}\0${sourceRevision}\0${startByte}\0${endByte}`);
  return [h.slice(0, 8), h.slice(8, 12), h.slice(12, 16), h.slice(16, 20), h.slice(20, 32)].join('-');
}

export function formatEg2DocumentInputV1(sourceRef, content) {
  return `title: ${sourceRef} | text: ${content.trim()}`;
}

// Token-budgeted evaluation windows. Coordinates always refer to original bytes.
export async function planTokenWindowsV1({ sourceBytes, sourceRef, countTokens, maxTokens, overlapTokens = 0 }) {
  if (typeof countTokens !== 'function' || !Number.isSafeInteger(maxTokens) || maxTokens <= 0
    || !Number.isSafeInteger(overlapTokens) || overlapTokens < 0 || overlapTokens >= maxTokens) {
    throw new Error('TOKEN_WINDOW_BUDGET_INVALID');
  }
  const bytes = Buffer.from(sourceBytes);
  let source;
  try { source = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes); }
  catch { throw new Error('TOKEN_WINDOW_SOURCE_NOT_UTF8'); }
  const offsets = [0];
  for (const point of source) offsets.push(offsets.at(-1) + Buffer.byteLength(point));
  const count = async input => {
    const result = await countTokens([input]);
    if (!Array.isArray(result) || result.length !== 1 || !Number.isSafeInteger(result[0]) || result[0] < 0) {
      throw new Error('TOKEN_WINDOW_COUNT_INVALID');
    }
    return result[0];
  };
  const slice = (start, end) => bytes.subarray(offsets[start], offsets[end]).toString('utf8');
  const windows = [];
  let start = 0;
  while (start < offsets.length - 1) {
    // Bound tokenizer requests even for extremely large files. Every accepted
    // window is measured with the exact document prefix, including the last.
    let low = start + 1, high = Math.min(offsets.length - 1, start + maxTokens * 6), end = start, tokens = 0;
    while (low <= high) {
      const mid = Math.floor((low + high) / 2);
      const n = await count(formatEg2DocumentInputV1(sourceRef, slice(start, mid)));
      if (n <= maxTokens) { end = mid; tokens = n; low = mid + 1; } else high = mid - 1;
    }
    if (end <= start) throw new Error('TOKEN_WINDOW_CANNOT_FIT');
    windows.push({ byteStart: offsets[start], byteEnd: offsets[end], text: slice(start, end), tokenCount: tokens });
    if (end === offsets.length - 1) break;
    let next = end;
    if (overlapTokens) {
      low = start + 1; high = end;
      while (low <= high) {
        const mid = Math.floor((low + high) / 2);
        if (await count(slice(mid, end)) <= overlapTokens) { next = mid; high = mid - 1; } else low = mid + 1;
      }
    }
    start = next;
  }
  return windows;
}

/**
 * @param countTokens async (inputs: string[]) => number[]  token count per formatted EG2 input
 */
export async function planReplacementChunksV1({
  sourceBytes,
  sourceRef,
  countTokens,
  maxTokens = 512,
  size = 800,
  overlap = 100,
}) {
  if (!Number.isSafeInteger(maxTokens) || maxTokens <= 0 || !Number.isSafeInteger(size) || size <= 0
    || !Number.isSafeInteger(overlap) || overlap < 0 || overlap >= size || typeof countTokens !== 'function') {
    throw new Error('RECHUNK_BUDGET_INVALID');
  }
  const bytes = Buffer.from(sourceBytes);
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new Error(`RECHUNK_SOURCE_NOT_UTF8:${sourceRef}`);
  }
  const sourceRevision = `sha256:${hex(bytes)}`;
  // Window coordinates are UTF-16 offsets. Build the UTF-8 boundary map once
  // so large files do not repeatedly encode every preceding character.
  const byteOffsets = new Float64Array(text.length + 1).fill(-1);
  byteOffsets[0] = 0;
  let utf16Offset = 0, byteOffset = 0;
  for (const character of text) {
    utf16Offset += character.length;
    byteOffset += Buffer.byteLength(character, 'utf8');
    byteOffsets[utf16Offset] = byteOffset;
  }

  let pending = text.length
    ? chunkTextAtUtf8BoundariesV1(text, size, overlap).map((w) => ({ start: w.start, end: w.end }))
    : [];
  const accepted = [];
  while (pending.length) {
    const candidates = pending.filter((w) => text.slice(w.start, w.end).trim().length > 0);
    pending = [];
    if (!candidates.length) break;
    const counts = await countTokens(
      candidates.map((w) => formatEg2DocumentInputV1(sourceRef, text.slice(w.start, w.end)))
    );
    if (counts.length !== candidates.length || !counts.every((n) => Number.isSafeInteger(n) && n > 0)) {
      throw new Error('RECHUNK_TOKEN_COUNT_RESPONSE_INVALID');
    }
    candidates.forEach((w, i) => {
      if (counts[i] <= maxTokens) {
        accepted.push({ ...w, tokenCount: counts[i] });
        return;
      }
      const length = w.end - w.start;
      if (length < 2) throw new Error(`RECHUNK_WINDOW_CANNOT_FIT:${sourceRef}:${w.start}`);
      let middle = w.start + Math.floor(length / 2);
      const code = text.charCodeAt(middle);
      if (code >= 0xdc00 && code <= 0xdfff) middle += 1;
      if (middle <= w.start || middle >= w.end) throw new Error(`RECHUNK_WINDOW_CANNOT_FIT:${sourceRef}:${w.start}`);
      pending.push({ start: w.start, end: middle }, { start: middle, end: w.end });
    });
  }

  accepted.sort((a, b) => a.start - b.start || a.end - b.end);
  const chunks = accepted.map((w) => {
    const content = text.slice(w.start, w.end);
    const startByte = byteOffsets[w.start];
    const endByte = byteOffsets[w.end];
    if (startByte === undefined || endByte === undefined || startByte < 0 || endByte < 0) {
      throw new Error(`RECHUNK_UTF8_BOUNDARY_INVALID:${sourceRef}`);
    }
    const span = qualifyChunkSourceSpanV1({ sourceBytes: bytes, chunkContent: content, sourceRef, startByte, endByte });
    if (span.status !== 'BYTE_MATCH_NOT_ADMITTED') throw new Error(`RECHUNK_SPAN_REJECTED:${sourceRef}:${span.reason}`);
    return {
      qdrantId: replacementQdrantIdV1({ sourceRef, sourceRevision, startByte, endByte }),
      content,
      contentHash: hex(content),
      tokenCount: w.tokenCount,
      span,
    };
  });
  return { sourceRef, sourceRevision, sourceByteLength: bytes.length, chunks };
}
