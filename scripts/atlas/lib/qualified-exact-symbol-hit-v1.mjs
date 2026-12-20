// Match only revision-bound, source-contained registry declarations.
export function extractQualifiedSymbolQueryTermsV1(query) {
  if (typeof query !== 'string') return [];
  return [...new Set((query.match(/[\p{L}_$][\p{L}\p{N}_$]*(?:(?:\.|::|#)[\p{L}_$][\p{L}\p{N}_$]*)*/gu) ?? [])
    .filter(term => term.length >= 3 && term.length <= 101))].slice(0, 32);
}

export function resolveUniqueQualifiedSymbolHitV1(document, symbols, terms, structuralNodes = []) {
  const matches = symbols.filter(symbol => terms.some(term => {
    if (resolveQualifiedSymbolSpanV1(document, symbol, term)) return true;
    const anchor = resolveQualifiedSymbolAnchorV1(document, symbol, term);
    if (!anchor || !Array.isArray(structuralNodes)) return false;
    const name = symbol.qualified_name.split(/::|\.|#/).at(-1);
    return structuralNodes.some(node => node.name === name && Number.isSafeInteger(node.byte_start) &&
      Number.isSafeInteger(node.byte_end) && node.byte_start <= anchor.nameStartByte &&
      node.byte_end >= anchor.nameEndByte && node.byte_start >= anchor.startByte && node.byte_end <= anchor.endByte &&
      /^(?:[a-z_]+_declaration|[a-z_]+_definition|[a-z_]+_signature|variable_declarator|(?:function|struct|enum|trait|type|const|static)_item|class_definition|function_definition)$/.test(node.node_type ?? ''));
  }));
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

// Registry spans can cover declarations in several languages. Match the
// declaration at the start of the span, never a call or a later occurrence.
function declarationPatternV1(name, sourceRef, symbolKind) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const identifier = `(${escaped})`;
  const boundary = '(?![\\p{L}\\p{N}_$])';
  const prefix = '^[ \\t]*';
  if (/\.pyi?$/i.test(sourceRef)) {
    return new RegExp(prefix + '(?:(?:async[ \\t]+)?def|class)[ \\t]+' + identifier + boundary, 'du');
  }
  if (/\.go$/i.test(sourceRef)) {
    return new RegExp(prefix + '(?:func[ \\t]+(?:\\([^\\r\\n)]*\\)[ \\t]*)?|(?:type|const|var)[ \\t]+)' + identifier + boundary, 'du');
  }
  if (/\.rs$/i.test(sourceRef)) {
    return new RegExp(prefix + '(?:pub(?:\\([^\\r\\n)]*\\))?[ \\t]+)?(?:(?:async|unsafe)[ \\t]+)*(?:fn|struct|enum|trait|type|const|static)[ \\t]+' + identifier + boundary, 'du');
  }
  if (/\.sql$/i.test(sourceRef)) {
    // SQL names may be schema-qualified or quoted. Restrict matching to
    // CREATE declarations at the registered byte boundary.
    return new RegExp(prefix + 'CREATE[ \\t]+(?:OR[ \\t]+REPLACE[ \\t]+)?(?:UNIQUE[ \\t]+)?'
      + '(?:TABLE|INDEX|FUNCTION|PROCEDURE|VIEW|TYPE|SCHEMA)[ \\t]+'
      + '(?:IF[ \\t]+NOT[ \\t]+EXISTS[ \\t]+)?(?:(?:[a-z_][a-z_0-9]*|"[^"\\r\\n]+")\\.)?'
      + '"?' + identifier + '"?' + boundary, 'diu');
  }
  if (/\.(?:[cm]?[jt]sx?|svelte)$/i.test(sourceRef)) {
    if (symbolKind === 'method') {
      // Require a registry method and a method body at the span start.
      // Calls, property accesses and signatures without bodies are excluded.
      return new RegExp(prefix + '(?:(?:public|private|protected|static|async|readonly|override)[ \\t]+)*'
        + identifier + boundary + '(?:<[^>\\r\\n]*>)?[ \\t]*\\([^\\r\\n]*\\)[ \\t]*(?::[^\\r\\n{]+)?[ \\t]*\\{', 'du');
    }
    return new RegExp(prefix + '(?:export\\s+)?(?:declare\\s+)?(?:default\\s+)?(?:async\\s+)?(?:interface|class|function|type|enum|const|let|var)\\s+' + identifier + boundary, 'du');
  }
  return null;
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
    const declaration = declarationPatternV1(name, document.sourceRef, symbol.symbol_kind);
    if (!declaration || !declaration.test(source.subarray(c.start, c.end).toString('utf8'))) continue;
    const key = `${c.start}:${c.end}`;
    if (!matches.has(key)) matches.set(key, { startByte: c.start, endByte: c.end, space: c.space });
  }
  return matches.size === 1 ? [...matches.values()][0] : null;
}

// A declaration may cross chunk boundaries. Resolve its full registry span
// against the source first, then require the CST name anchor inside this chunk.
export function resolveQualifiedSymbolAnchorV1(document, symbol, query) {
  if (!Buffer.isBuffer(document?.sourceBytes) || !Number.isSafeInteger(document.byteStart) ||
      !Number.isSafeInteger(document.byteEnd) || document.byteStart < 0 ||
      document.byteEnd > document.sourceBytes.length || document.byteEnd <= document.byteStart) return null;
  const full = resolveQualifiedSymbolSpanV1({ ...document, byteStart: 0, byteEnd: document.sourceBytes.length }, symbol, query);
  if (!full) return null;
  const name = symbol.qualified_name.split(/::|\.|#/).at(-1);
  const prefix = document.sourceBytes.subarray(full.startByte, full.endByte);
  const nameBytes = Buffer.from(name);
  const pattern = declarationPatternV1(name, document.sourceRef, symbol.symbol_kind);
  const text = prefix.toString('utf8');
  const matched = pattern?.exec(text);
  const range = matched?.indices?.[1];
  if (!range) return null;
  const offset = Buffer.byteLength(text.slice(0, range[0]), 'utf8');
  if (!prefix.subarray(offset, offset + nameBytes.length).equals(nameBytes)) return null;
  const startByte = full.startByte + offset, endByte = startByte + nameBytes.length;
  if (startByte < document.byteStart || endByte > document.byteEnd) return null;
  return { ...full, nameStartByte: startByte, nameEndByte: endByte };
}
