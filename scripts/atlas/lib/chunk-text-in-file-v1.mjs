/**
 * Is a stored chunk's text really in the file it is bound to? Pure: the caller reads the bytes.
 * A matching file digest on a chunk row does not answer this (old `card:` rows got their digest later, by path).
 *
 * - Exact means the UTF-8 bytes of the whole stored text occur in the file bytes. Nothing is normalized first.
 * - Line endings: a match only after CRLF becomes LF is TEXT_LINE_ENDINGS_DIFFER, not a pass.
 * - BOM and trimming: a chunk without the file's leading BOM is exact. A chunk that matches only after JavaScript
 *   trim(), which also removes a BOM, is TEXT_EDGE_WHITESPACE_DIFFERS. Other whitespace differences have their own class.
 * - Overlap: each chunk is checked alone, so overlapping or repeated text is fine. No position is claimed.
 * - Formatted text: "[path] .key:" JSON sections are built by the chunker, so they are a class of their own.
 */
import { createHash } from 'node:crypto';

export const CHUNK_TEXT_CLASSES_V1 = Object.freeze([
  'EXACT', 'TEXT_LINE_ENDINGS_DIFFER', 'TEXT_EDGE_WHITESPACE_DIFFERS', 'TEXT_INNER_WHITESPACE_DIFFERS',
  'TEXT_IS_FORMATTED_JSON_SECTION', 'TEXT_LINES_IN_FILE_BUT_NOT_TOGETHER', 'TEXT_NOT_IN_FILE',
  'TEXT_MISSING', 'FILE_NOT_UTF8', 'FILE_UNREADABLE', 'FILE_BYTES_DIFFER_FROM_BOUND_DIGEST',
]);

/** EXACT, NEAR (same text apart from whitespace, or built by the chunker), WRONG, or NOT_CHECKABLE (no verdict). */
export function chunkTextGroupV1(name) {
  if (name === 'EXACT') return 'EXACT';
  if (name === 'TEXT_NOT_IN_FILE' || name === 'TEXT_LINES_IN_FILE_BUT_NOT_TOGETHER') return 'WRONG';
  return CHUNK_TEXT_CLASSES_V1.slice(1, 5).includes(name) ? 'NEAR' : 'NOT_CHECKABLE';
}

const lf = (value) => value.replace(/\r\n/g, '\n');
const squeeze = (value) => value.replace(/\s+/g, ' ').trim();
const lines = (value) => value.split('\n').map((line) => line.trim()).filter(Boolean);

/** Refuses bytes that do not match the bound digest. Pass null bytes for a file that could not be read. */
export function openBoundFileV1(bytes, boundSourceRevision) {
  if (!bytes) return { failure: 'FILE_UNREADABLE' };
  if (`sha256:${createHash('sha256').update(bytes).digest('hex')}` !== boundSourceRevision) return { failure: 'FILE_BYTES_DIFFER_FROM_BOUND_DIGEST' };
  return prepareFileTextV1(bytes);
}

export function prepareFileTextV1(bytes) {
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes); } catch { return { failure: 'FILE_NOT_UTF8' }; }
  // Only chunks that are not exact need these, so they are built on first use.
  const cache = {};
  const once = (name, make) => () => (cache[name] ??= make());
  const asLf = once('lf', () => lf(text));
  return { bytes, lf: asLf, squeezed: once('squeezed', () => squeeze(text)), lines: once('lines', () => new Set(lines(asLf()))) };
}

export function classifyChunkTextInFileV1({ sourceRef, content, file }) {
  if (file.failure) return file.failure;
  if (typeof content !== 'string' || !content.trim()) return 'TEXT_MISSING';
  if (file.bytes.includes(Buffer.from(content, 'utf8'))) return 'EXACT';
  const text = lf(content);
  if (file.lf().includes(text)) return 'TEXT_LINE_ENDINGS_DIFFER';
  if (file.lf().includes(text.trim())) return 'TEXT_EDGE_WHITESPACE_DIFFERS';
  if (/\.jsonc?$/.test(sourceRef) && text.trim().startsWith(`[${sourceRef}] `)) return 'TEXT_IS_FORMATTED_JSON_SECTION';
  if (file.squeezed().includes(squeeze(text))) return 'TEXT_INNER_WHITESPACE_DIFFERS';
  return lines(text).every((line) => file.lines().has(line)) ? 'TEXT_LINES_IN_FILE_BUT_NOT_TOGETHER' : 'TEXT_NOT_IN_FILE';
}
