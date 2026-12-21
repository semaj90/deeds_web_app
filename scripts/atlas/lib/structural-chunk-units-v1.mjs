/**
 * Pure helpers: turn the nested, overlapping /ast/chunk list into non-overlapping review units.
 * No I/O, no identity minting. Parser symbol IDs are observations, not canonical identity.
 */
import { createHash } from 'node:crypto';
import { lspPositionToUtf8ByteOffset, utf8ByteOffsetToLspPosition } from './lsp-utf16-utf8-coordinate-v1.mjs';
import { planReplacementChunksV1 } from './eg2-rechunk-plan-v1.mjs';

const WRAPPERS = new Set(['export_statement', 'decorated_definition', 'lexical_declaration', 'variable_declaration']);
const VALUE_NODES = new Set(['arrow_function', 'function_expression', 'function', 'class']);
const NON_DECLARATION_KINDS = new Set(['import', 'export', 'fragment']);
export const PRIMARY_ENGINE = 'treesitter-chunker';

export const sha256Hex = (bytes) => createHash('sha256').update(bytes).digest('hex');

/** Strict check of one byte span against the exact source bytes. Returns null when valid. */
export function spanProblem(bytes, text, start, end) {
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end <= start) return 'SPAN_INVALID';
  if (end > bytes.length) return 'SPAN_OUT_OF_BOUNDS';
  for (const offset of [start, end]) {
    const position = utf8ByteOffsetToLspPosition(text, offset);
    if (position === null) return 'SPAN_NOT_UTF8_BOUNDARY';
    if (lspPositionToUtf8ByteOffset(text, position) !== offset) return 'SPAN_LSP_ROUND_TRIP_MISMATCH';
  }
  return null;
}

/** Containment tree. Equal spans nest in parser order. Partial overlaps are reported, never merged. */
export function buildTree(chunks) {
  const ordered = chunks.map((chunk, order) => ({ ...chunk, order, children: [] }))
    .sort((a, b) => a.start_byte - b.start_byte || b.end_byte - a.end_byte || a.order - b.order);
  const roots = [];
  const stack = [];
  let partialOverlaps = 0;
  for (const node of ordered) {
    while (stack.length) {
      const top = stack[stack.length - 1];
      if (node.start_byte >= top.start_byte && node.end_byte <= top.end_byte) break;
      if (node.start_byte < top.end_byte) partialOverlaps++;
      stack.pop();
    }
    (stack.length ? stack[stack.length - 1].children : roots).push(node);
    stack.push(node);
  }
  return { roots, partialOverlaps };
}

/** Join a wrapper (`export`, decorator) with its one declaration; drop the value node inside a declarator. */
export function collapse(node) {
  let current = { ...node, children: node.children.map(collapse) };
  if (WRAPPERS.has(current.node_type) && current.children.length === 1) {
    const child = current.children[0];
    current = { ...child, start_byte: current.start_byte, end_byte: current.end_byte, wrapper: current.node_type };
  }
  if (current.node_type === 'variable_declarator' && current.children.length === 1) {
    const child = current.children[0];
    if (VALUE_NODES.has(child.node_type) && !child.name) current = { ...current, children: child.children };
  }
  return current;
}

const lineStartOf = (bytes, offset) => bytes.lastIndexOf(0x0a, offset - 1) + 1;
const lineEndOf = (bytes, offset) => {
  let end = bytes.indexOf(0x0a, offset);
  if (end === -1) end = bytes.length;
  return end > 0 && bytes[end - 1] === 0x0d ? end - 1 : end;
};

/** Widen to whole lines only over indentation, declaration keywords and a trailing `;`. */
export function expandToLines(bytes, start, end) {
  let [from, to] = [start, end];
  if (start > 0) {
    const lineStart = lineStartOf(bytes, start);
    const prefix = bytes.subarray(lineStart, start).toString('utf8');
    if (/^[ \t]*((export\s+)?(default\s+)?(declare\s+)?((const|let|var)\s+)?)$/.test(prefix)) from = lineStart;
  }
  if (!(end > 0 && bytes[end - 1] === 0x0a)) {
    const lineEnd = lineEndOf(bytes, end);
    if (lineEnd > end && /^[ \t]*[;,]?[ \t]*$/.test(bytes.subarray(end, lineEnd).toString('utf8'))) to = lineEnd;
  }
  return [from, to];
}

export function isLineAligned(bytes, start, end) {
  const startsClean = start === 0 || bytes[start - 1] === 0x0a;
  const endsClean = end === bytes.length || bytes[end] === 0x0a || bytes[end] === 0x0d || bytes[end - 1] === 0x0a;
  return startsClean && endsClean;
}

/** Every candidate (all tree levels) with its expanded span, so token counts can be fetched in one batch. */
export function candidates(bytes, roots) {
  const out = [];
  const visit = (node, parent) => {
    const [from, to] = expandToLines(bytes, node.start_byte, node.end_byte);
    node.span = [from, to];
    node.parent = parent;
    out.push(node);
    const named = node.name ? node : parent;
    for (const child of node.children) visit(child, named);
  };
  for (const root of roots) visit(root, null);
  return out;
}

/** Parent if it fits the window, otherwise its children. A leaf that does not fit stays reported as oversize. */
export function selectUnits(roots, tokensOf, tokenLimit) {
  const selected = [];
  const visit = (node, split) => {
    const tokens = tokensOf(node);
    if (tokens > tokenLimit && node.children.length) {
      for (const child of node.children) visit(child, true);
      return;
    }
    selected.push({ node, tokens, fromSplit: split, oversize: tokens > tokenLimit });
  };
  for (const root of roots) visit(root, false);
  return selected;
}

/** Build a bounded parent/child review hierarchy across token budgets.
 * Only measured, named declarations become documents. Parent links describe
 * byte containment in this source, and confer no canonical symbol authority.
 */
export function structuralHierarchyV1({ bytes, roots, tokensOf, limits = [128, 256, 384, 512] }) {
  if (!Buffer.isBuffer(bytes) || typeof tokensOf !== 'function' || !Array.isArray(limits)
    || !limits.length || limits.some(n => !Number.isSafeInteger(n) || n < 1)) {
    throw new Error('STRUCTURAL_HIERARCHY_INPUT_INVALID');
  }
  const source = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  const bySpan = new Map();
  for (const limit of [...new Set(limits)].sort((a, b) => a - b)) {
    for (const unit of selectUnits(roots, tokensOf, limit)) {
      const { node, tokens, oversize } = unit;
      if (oversize || !node.name) continue;
      if (!Number.isSafeInteger(tokens) || tokens < 0 || tokens > limit || !Array.isArray(node.span)
        || spanProblem(bytes, source, ...node.span)) throw new Error('STRUCTURAL_HIERARCHY_SPAN_INVALID');
      const [start, end] = node.span;
      const key = `${start}:${end}`;
      if (!bySpan.has(key)) bySpan.set(key, { start, end, tokens, name: node.name, limits: [] });
      bySpan.get(key).limits.push(limit);
    }
  }
  const units = [...bySpan.values()].sort((a, b) => a.start - b.start || b.end - a.end);
  const stack = [];
  for (const unit of units) {
    while (stack.length && unit.start >= stack.at(-1).end) stack.pop();
    const parent = stack.at(-1);
    if (parent && unit.end > parent.end) throw new Error('STRUCTURAL_HIERARCHY_CROSSING_SPANS');
    unit.parentSpan = parent ? [parent.start, parent.end] : null;
    stack.push(unit);
  }
  return units;
}

export function classifyUnit({ node, fromSplit, oversize }, file) {
  if (oversize) return { category: 'OVERSIZE_NEEDS_SPLIT', reason: 'NO_PARSER_CHILD_FITS_WINDOW' };
  if (file.engine !== PRIMARY_ENGINE) return { category: 'FALLBACK', reason: 'FALLBACK_PARSER' };
  if (file.rootHasError || file.syntaxStatus !== 'CLEAN') return { category: 'FALLBACK', reason: 'PARSE_ERRORS' };
  if (NON_DECLARATION_KINDS.has(node.kind)) return { category: 'FALLBACK', reason: 'NON_DECLARATION' };
  if (!node.name) return { category: 'FALLBACK', reason: 'UNNAMED' };
  return fromSplit || node.parent
    ? { category: 'STRUCTURAL_SUBCHUNK', reason: fromSplit ? 'PARENT_OVER_WINDOW' : 'NESTED' }
    : { category: 'COMPLETE_DECLARATION', reason: null };
}

export function overlappingPairs(spans) {
  const sorted = [...spans].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let reach = -1;
  let count = 0;
  for (const [start, end] of sorted) {
    if (start < reach) count++;
    reach = Math.max(reach, end);
  }
  return count;
}

const isSpace = (byte) => byte === 0x20 || byte === 0x09 || byte === 0x0a || byte === 0x0d;

/** Share of non-whitespace source bytes inside at least one span. */
export function coverage(bytes, spans) {
  const mask = new Uint8Array(bytes.length);
  for (const [start, end] of spans) mask.fill(1, start, end);
  let total = 0;
  let covered = 0;
  for (let i = 0; i < bytes.length; i++) {
    if (isSpace(bytes[i])) continue;
    total++;
    covered += mask[i];
  }
  return { covered, total };
}

/** Non-whitespace ranges left uncovered inside a parent replaced by child units. */
export function uncoveredNonWhitespaceRanges(bytes, [parentStart, parentEnd], spans) {
  const clipped = spans
    .map(([start, end]) => [Math.max(parentStart, start), Math.min(parentEnd, end)])
    .filter(([start, end]) => end > start)
    .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const merged = [];
  for (const [start, end] of clipped) {
    const last = merged.at(-1);
    if (last && start <= last[1]) last[1] = Math.max(last[1], end);
    else merged.push([start, end]);
  }
  const gaps = [];
  let cursor = parentStart;
  const addGap = (start, end) => {
    for (let offset = start; offset < end; offset++) {
      if (!isSpace(bytes[offset])) {
        gaps.push([start, end]);
        return;
      }
    }
  };
  for (const [start, end] of merged) {
    if (start > cursor) addGap(cursor, start);
    cursor = Math.max(cursor, end);
  }
  if (cursor < parentEnd) addGap(cursor, parentEnd);
  return gaps;
}

/** Plan source-only residuals around selected structural units. No symbol identity is inferred. */
export async function planStructuralResidualsV1({ bytes, sourceRef, spans, countTokens, maxTokens = 512 }) {
  if (!Buffer.isBuffer(bytes) || !Array.isArray(spans) || typeof sourceRef !== 'string' || !sourceRef) {
    throw new Error('STRUCTURAL_RESIDUAL_INPUT_INVALID');
  }
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  for (const span of spans) {
    if (!Array.isArray(span) || span.length !== 2 || spanProblem(bytes, text, ...span)) {
      throw new Error('STRUCTURAL_RESIDUAL_SPAN_INVALID');
    }
  }
  const gaps = uncoveredNonWhitespaceRanges(bytes, [0, bytes.length], spans);
  const chunks = [];
  for (const [start, end] of gaps) {
    const plan = await planReplacementChunksV1({ sourceBytes: bytes.subarray(start, end), sourceRef,
      countTokens, maxTokens, size: 800, overlap: 0 });
    for (const chunk of plan.chunks) {
      const byteStart = start + chunk.span.startByte, byteEnd = start + chunk.span.endByte;
      if (!bytes.subarray(byteStart, byteEnd).equals(Buffer.from(chunk.content, 'utf8'))) {
        throw new Error('STRUCTURAL_RESIDUAL_READBACK_MISMATCH');
      }
      chunks.push({ byteStart, byteEnd, content: chunk.content, tokenCount: chunk.tokenCount,
        contentSha256: sha256Hex(Buffer.from(chunk.content, 'utf8')), authority: 'SOURCE_TEXT_ONLY_NO_SYMBOL_ASSERTION' });
    }
  }
  const remaining = uncoveredNonWhitespaceRanges(bytes, [0, bytes.length],
    [...spans, ...chunks.map(c => [c.byteStart, c.byteEnd])]);
  if (remaining.length) throw new Error('STRUCTURAL_RESIDUAL_COVERAGE_INCOMPLETE');
  return { chunks, remainingNonWhitespace: remaining, authority: 'PROPOSAL_ONLY' };
}

/** How one old snippet relates to the new units of the same file. */
export function compareOldSpan(bytes, [oldStart, oldEnd], units) {
  const overlapping = units.filter((u) => u.span[0] < oldEnd && u.span[1] > oldStart);
  const declarations = overlapping.filter((u) => u.category === 'COMPLETE_DECLARATION' || u.category === 'STRUCTURAL_SUBCHUNK');
  return {
    oldLineAligned: isLineAligned(bytes, oldStart, oldEnd),
    overlappingUnits: overlapping.length,
    insideOneUnit: overlapping.some((u) => u.span[0] <= oldStart && u.span[1] >= oldEnd),
    declarationsTouched: declarations.length,
    declarationsCut: declarations.filter((u) => u.span[0] < oldStart || u.span[1] > oldEnd).length,
    namedDeclarationsAvailable: declarations.length > 0,
  };
}

export const normalizedContent = (text) => text.replace(/\r\n/g, '\n').trim();
