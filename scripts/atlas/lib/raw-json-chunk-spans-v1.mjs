/** Exact UTF-8 source slices for bounded top-level JSON chunks. */

const isWhitespace = (value) => value === 0x20 || value === 0x09 || value === 0x0a || value === 0x0d;

function skipWhitespace(bytes, offset) {
  let cursor = offset;
  while (cursor < bytes.length && isWhitespace(bytes[cursor])) cursor += 1;
  return cursor;
}

function scanStringEnd(bytes, start) {
  if (bytes[start] !== 0x22) throw new Error('JSON_STRING_EXPECTED');
  let cursor = start + 1;
  while (cursor < bytes.length) {
    const value = bytes[cursor];
    if (value === 0x22) return cursor + 1;
    if (value === 0x5c) {
      cursor += 2;
      continue;
    }
    cursor += 1;
  }
  throw new Error('JSON_STRING_UNTERMINATED');
}

function scanValueEnd(bytes, start) {
  const first = bytes[start];
  if (first === 0x22) return scanStringEnd(bytes, start);
  if (first === 0x7b || first === 0x5b) {
    const stack = [first === 0x7b ? 0x7d : 0x5d];
    let cursor = start + 1;
    while (cursor < bytes.length && stack.length > 0) {
      const value = bytes[cursor];
      if (value === 0x22) {
        cursor = scanStringEnd(bytes, cursor);
        continue;
      }
      if (value === 0x7b) stack.push(0x7d);
      else if (value === 0x5b) stack.push(0x5d);
      else if (value === 0x7d || value === 0x5d) {
        if (stack.pop() !== value) throw new Error('JSON_CONTAINER_MISMATCH');
      }
      cursor += 1;
    }
    if (stack.length !== 0) throw new Error('JSON_CONTAINER_UNTERMINATED');
    return cursor;
  }
  let cursor = start;
  while (cursor < bytes.length && !isWhitespace(bytes[cursor])
    && bytes[cursor] !== 0x2c && bytes[cursor] !== 0x5d && bytes[cursor] !== 0x7d) cursor += 1;
  if (cursor === start) throw new Error('JSON_VALUE_EXPECTED');
  return cursor;
}

function chunkRecord(bytes, startByte, endByte, keyPath, chunkKind) {
  return {
    text: bytes.subarray(startByte, endByte).toString('utf8'),
    sourceByteStart: startByte,
    sourceByteEnd: endByte,
    key_path: keyPath,
    chunk_kind: chunkKind,
    chunk_source: 'RAW_JSON_SOURCE_SLICE',
  };
}

function splitRange(bytes, startByte, endByte, keyPath, chunkKind, maxChunkBytes, maxChunks) {
  const chunks = [];
  let start = startByte;
  while (start < endByte && chunks.length < maxChunks) {
    let end = Math.min(endByte, start + maxChunkBytes);
    while (end < endByte && end > start && (bytes[end] & 0xc0) === 0x80) end -= 1;
    if (end <= start) throw new Error('JSON_CHUNK_UTF8_BOUNDARY_INVALID');
    const suffix = start === startByte && end === endByte ? '' : `#bytes:${start}-${end}`;
    chunks.push(chunkRecord(bytes, start, end, `${keyPath}${suffix}`, chunkKind));
    start = end;
  }
  return chunks;
}

/**
 * Return bounded exact-source top-level object members or array item groups.
 * The returned content excludes synthetic labels and is byte-identical to the
 * declared source slice. Callers should JSON-parse the input before using this.
 */
export function extractRawJsonChunkSpansV1(sourceBytes, {
  maxChunks = 500,
  groupSize = 20,
  maxChunkBytes = 4096,
} = {}) {
  if (!(Buffer.isBuffer(sourceBytes) || sourceBytes instanceof Uint8Array)) throw new TypeError('JSON_SOURCE_BYTES_REQUIRED');
  if (!Number.isSafeInteger(maxChunks) || maxChunks < 1) throw new TypeError('JSON_MAX_CHUNKS_INVALID');
  if (!Number.isSafeInteger(groupSize) || groupSize < 1) throw new TypeError('JSON_GROUP_SIZE_INVALID');
  if (!Number.isSafeInteger(maxChunkBytes) || maxChunkBytes < 1) throw new TypeError('JSON_MAX_CHUNK_BYTES_INVALID');
  const bytes = Buffer.from(sourceBytes);
  let cursor = skipWhitespace(bytes, 0);
  const root = bytes[cursor];
  const chunks = [];

  if (root === 0x7b) {
    cursor = skipWhitespace(bytes, cursor + 1);
    while (cursor < bytes.length && bytes[cursor] !== 0x7d && chunks.length < maxChunks) {
      const entryStart = cursor;
      const keyEnd = scanStringEnd(bytes, cursor);
      const key = JSON.parse(bytes.subarray(cursor, keyEnd).toString('utf8'));
      cursor = skipWhitespace(bytes, keyEnd);
      if (bytes[cursor] !== 0x3a) throw new Error('JSON_OBJECT_COLON_EXPECTED');
      const valueStart = skipWhitespace(bytes, cursor + 1);
      const entryEnd = scanValueEnd(bytes, valueStart);
      chunks.push(...splitRange(bytes, entryStart, entryEnd, `.${key}`, 'json-key', maxChunkBytes, maxChunks - chunks.length));
      cursor = skipWhitespace(bytes, entryEnd);
      if (bytes[cursor] === 0x2c) cursor = skipWhitespace(bytes, cursor + 1);
      else if (bytes[cursor] !== 0x7d) throw new Error('JSON_OBJECT_SEPARATOR_EXPECTED');
    }
    return chunks;
  }

  if (root === 0x5b) {
    cursor = skipWhitespace(bytes, cursor + 1);
    let groupStart = null;
    let groupFirstIndex = 0;
    let itemIndex = 0;
    let groupCount = 0;
    while (cursor < bytes.length && bytes[cursor] !== 0x5d) {
      const itemStart = cursor;
      const itemEnd = scanValueEnd(bytes, itemStart);
      if (groupStart === null) groupStart = itemStart;
      groupCount += 1;
      itemIndex += 1;
      cursor = skipWhitespace(bytes, itemEnd);
      const finished = cursor >= bytes.length || bytes[cursor] === 0x5d;
      if (groupCount >= groupSize || finished) {
        chunks.push(...splitRange(bytes, groupStart, itemEnd, `[${groupFirstIndex}..${itemIndex - 1}]`, 'json-array', maxChunkBytes, maxChunks - chunks.length));
        if (chunks.length >= maxChunks) return chunks;
        groupStart = null;
        groupFirstIndex = itemIndex;
        groupCount = 0;
      }
      if (bytes[cursor] === 0x2c) cursor = skipWhitespace(bytes, cursor + 1);
      else if (bytes[cursor] !== 0x5d) throw new Error('JSON_ARRAY_SEPARATOR_EXPECTED');
    }
    return chunks;
  }
  return [];
}
