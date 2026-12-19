// Match only revision-bound, source-contained registry declarations.
export function extractQualifiedSymbolQueryTermsV1(query) {
  if (typeof query !== 'string') return [];
  return [...new Set((query.match(/[\p{L}_$][\p{L}\p{N}_$]*(?:(?:\.|::|#)[\p{L}_$][\p{L}\p{N}_$]*)*/gu) ?? [])
    .filter(term => term.length >= 3 && term.length <= 101))].slice(0, 32);
}

export function resolveUniqueQualifiedSymbolHitV1(document, symbols, terms) {
  const matches = symbols.filter(symbol => terms.some(term => resolveQualifiedSymbolSpanV1(document, symbol, term)));
  return matches.length === 1 ? matches[0].symbol_version_id : null;
}

export function qualifiedExactSymbolHitsV1(document, symbols, query) {
  if (typeof query !== 'string' || !query.trim()) return [];
  return symbols.filter(s => {
    if (s.chunk_row_id !== document.candidateId || s.source_ref !== document.sourceRef ||
        s.source_revision !== document.sourceRevision || s.workspace_revision !== document.workspaceRevision ||
        !Number.isInteger(s.byte_start) || !Number.isInteger(s.byte_end) || s.byte_start < document.byteStart ||
        s.byte_end > document.byteEnd || s.byte_end > document.sourceBytes.length || s.byte_end <= s.byte_start ||
        typeof s.symbol_version_id !== 'string' || !s.symbol_version_id || typeof s.qualified_name !== 'string') return false;
    const name = s.qualified_name.split(/::|\.|#/).at(-1);
    if (!name || (query !== name && query !== s.qualified_name)) return false;
    const bytes = document.sourceBytes.subarray(s.byte_start, s.byte_end);
    let text;
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return false; }
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(?<![\\p{L}\\p{N}_$])${escaped}(?![\\p{L}\\p{N}_$])`, 'u').test(text);
  });
}

// Historical registry offsets may describe raw bytes or CRLF-normalized bytes.
// Refuse when both interpretations match different source ranges.
export function resolveQualifiedSymbolSpanV1(document, symbol, query) {
  if (!Buffer.isBuffer(document?.sourceBytes) || !Number.isSafeInteger(symbol?.byte_start) ||
      !Number.isSafeInteger(symbol?.byte_end) || symbol.byte_start < 0 || symbol.byte_end <= symbol.byte_start) return null;
  const source = document.sourceBytes;
  const boundaries = [0];
  for (let i = 0; i < source.length;) {
    i += source[i] === 13 && source[i + 1] === 10 ? 2 : 1;
    boundaries.push(i);
  }
  const candidates = [
    { start: symbol.byte_start, end: symbol.byte_end, space: 'raw' },
    { start: boundaries[symbol.byte_start], end: boundaries[symbol.byte_end], space: 'crlf_to_lf_v1' },
  ];
  const matches = new Map();
  for (const c of candidates) {
    if (!Number.isSafeInteger(c.start) || !Number.isSafeInteger(c.end)) continue;
    if (!qualifiedExactSymbolHitsV1(document, [{ ...symbol, byte_start: c.start, byte_end: c.end }], query).length) continue;
    // A name somewhere in a large slice cannot establish its declaration boundary.
    const name = symbol.qualified_name.split(/::|\.|#/).at(-1);
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const declaration = new RegExp(`^[ \\t]*(?:export\\s+)?(?:declare\\s+)?(?:default\\s+)?(?:async\\s+)?(?:interface|class|function|type|enum|const|let|var)\\s+${escaped}(?![\\p{L}\\p{N}_$])`, 'u');
    if (!declaration.test(source.subarray(c.start, c.end).toString('utf8'))) continue;
    const key = `${c.start}:${c.end}`;
    if (!matches.has(key)) matches.set(key, { startByte: c.start, endByte: c.end, space: c.space });
  }
  return matches.size === 1 ? [...matches.values()][0] : null;
}
