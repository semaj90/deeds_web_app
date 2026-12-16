/** Translate ast-grep UTF-16 indices from a compiler script block to original
 * source coordinates. Reject split surrogate pairs and mismatched byte slices. */
export function bindSvelteScriptSpanV1(source, start, end, range, nodeText) {
  const a = range.start.index;
  const b = range.end.index;
  const boundary = (i) => Number.isInteger(i) && i >= 0 && i <= source.length &&
    !(i > 0 && i < source.length && /[\uD800-\uDBFF]/u.test(source[i - 1]) && /[\uDC00-\uDFFF]/u.test(source[i]));
  if (![start, end, start + a, start + b].every(boundary) || a < 0 || b < a || start + b > end || end < start) {
    throw new Error('SVELTE_SOURCE_COORDINATE_INVALID');
  }
  const absoluteStart = start + a;
  const absoluteEnd = start + b;
  const startByte = Buffer.byteLength(source.slice(0, absoluteStart));
  const endByte = Buffer.byteLength(source.slice(0, absoluteEnd));
  const expected = Buffer.from(nodeText ?? source.slice(start + a, start + b));
  if (!Buffer.from(source).subarray(startByte, endByte).equals(expected)) throw new Error('SVELTE_SOURCE_BYTE_MISMATCH');
  return { start: { index: absoluteStart }, end: { index: absoluteEnd }, startByte, endByte };
}

/** Verify a translated Svelte occurrence against original UTF-8 bytes.
 * Parser range indices are UTF-16 code-unit offsets; persisted spans are bytes. */
export function verifySvelteOccurrenceByteSpanV1(sourceBytes, sourceText, range) {
  const startIndex = range?.start?.index;
  const endIndex = range?.end?.index;
  const startByte = range?.startByte;
  const endByte = range?.endByte;
  const isBoundary = (index) => Number.isSafeInteger(index) && index >= 0 && index <= sourceText.length
    && !(index > 0 && index < sourceText.length
      && /[\uD800-\uDBFF]/u.test(sourceText[index - 1])
      && /[\uDC00-\uDFFF]/u.test(sourceText[index]));
  if (!Buffer.isBuffer(sourceBytes) || typeof sourceText !== 'string'
    || !Buffer.from(sourceText, 'utf8').equals(sourceBytes)) return { valid: false, reason: 'SOURCE_BYTES_MISMATCH' };
  if (!isBoundary(startIndex) || !isBoundary(endIndex) || endIndex <= startIndex) {
    return { valid: false, reason: 'UTF16_RANGE_INVALID' };
  }
  if (!Number.isSafeInteger(startByte) || !Number.isSafeInteger(endByte)
    || startByte < 0 || endByte <= startByte || endByte > sourceBytes.length) {
    return { valid: false, reason: 'UTF8_BYTE_RANGE_INVALID' };
  }
  if (startByte !== Buffer.byteLength(sourceText.slice(0, startIndex), 'utf8')
    || endByte !== Buffer.byteLength(sourceText.slice(0, endIndex), 'utf8')) {
    return { valid: false, reason: 'UTF16_UTF8_OFFSET_MISMATCH' };
  }
  const slice = sourceBytes.subarray(startByte, endByte);
  if (!Buffer.from(slice.toString('utf8'), 'utf8').equals(slice)) {
    return { valid: false, reason: 'SPAN_NOT_UTF8_BOUNDARY' };
  }
  return { valid: true, startByte, endByte };
}
