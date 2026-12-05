import { createHash } from 'node:crypto';
import { readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import ts from 'typescript';

const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
export const SOURCE_CODE_EXTENSIONS = new Set(['.c', '.cc', '.cpp', '.cxx', '.cu', '.go', '.h', '.hpp', '.js', '.jsx', '.mjs', '.mts', '.py', '.rs', '.ts', '.tsx']);
const JS_TS_EXTENSIONS = new Set(['.js', '.jsx', '.mjs', '.mts', '.ts', '.tsx']);
const BRACE_LANG_EXTENSIONS = new Set(['.c', '.cc', '.cpp', '.cxx', '.cu', '.go', '.h', '.hpp', '.rs']);
const SYMBOL_DECLARATION = /^\s*(?:(?:export|default|async|pub|static|inline)\s+)*(?:function\s+|class\s+|interface\s+|type\s+|def\s+|pub\s+(?:async\s+)?fn\s+|fn\s+|func\s+(?:\([^)]*\)\s*)?|(?:struct|enum|trait)\s+)([A-Za-z_$][\w$]*)/;
const PY_DECLARATION = /^(\s*)(?:async\s+def|def|class)\s+([A-Za-z_]\w*)\b/;
const BRACE_FUNC_DECLARATION = /^\s*(?:(?:template\s*<[^>]*>\s*)?(?:(?:static|inline|constexpr|virtual|extern|__global__|__device__|__host__|pub(?:\([^)]*\))?|async|unsafe)\s+)*(?:[A-Za-z_~][\w:<>*&\s]*\s+)?([A-Za-z_~][\w:]*(?:::[A-Za-z_~]\w*)?)\s*\([^;]*\)\s*(?:const\s*)?(?:noexcept\s*)?(?:->\s*[^{]+)?\{|^\s*func\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w*)\s*\(|^\s*(?:pub\s+)?(?:async\s+)?(?:fn|struct|enum|trait|impl)\s+([A-Za-z_]\w*))/;
const STOP_TERMS = new Set(['about', 'above', 'after', 'again', 'against', 'all', 'also', 'am', 'an', 'and', 'any', 'are', 'as', 'at', 'be', 'because', 'been', 'before', 'being', 'below', 'between', 'both', 'but', 'by', 'can', 'could', 'did', 'do', 'does', 'doing', 'down', 'during', 'each', 'few', 'for', 'from', 'further', 'had', 'has', 'have', 'having', 'he', 'her', 'here', 'hers', 'him', 'himself', 'his', 'how', 'i', 'if', 'in', 'into', 'is', 'it', 'its', 'itself', 'just', 'me', 'more', 'most', 'my', 'no', 'nor', 'not', 'now', 'of', 'off', 'on', 'once', 'only', 'or', 'other', 'ought', 'our', 'out', 'over', 'own', 'same', 'she', 'should', 'so', 'some', 'such', 'than', 'that', 'the', 'their', 'them', 'then', 'there', 'these', 'they', 'this', 'those', 'through', 'too', 'under', 'until', 'up', 'very', 'was', 'we', 'were', 'what', 'when', 'where', 'which', 'while', 'who', 'whom', 'why', 'will', 'with', 'would', 'you', 'your', 'must', 'without', 'run', 'code', 'file', 'files', 'task', 'tasks', 'module', 'modules', 'source', 'using']);

export function exactTopicMatchesV1(text, entries) {
  const haystack = String(text ?? '').toLocaleLowerCase('en-US');
  return (entries ?? []).flatMap((entry) => {
    const matchedTerms = [...new Set((entry.terms ?? []).filter((term) => {
      const escaped = String(term).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return term && new RegExp(`(^|[^\\p{L}\\p{N}_])${escaped.toLocaleLowerCase('en-US')}($|[^\\p{L}\\p{N}_])`, 'u').test(haystack);
    }))];
    return matchedTerms.length ? [{ topicId: entry.id, matchedTerms, evidenceStatus: entry.evidence_status ?? 'UNSPECIFIED', sourceRefs: entry.source_refs ?? [] }] : [];
  }).sort((a, b) => b.matchedTerms.length - a.matchedTerms.length || a.topicId.localeCompare(b.topicId));
}

export function exactTaxonomyMatchesV1(text, groups) {
  const input = String(text ?? '');
  return (groups ?? []).filter((group) => {
    if (!group?.group_id) return false;
    const escaped = String(group.group_id).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(^|[^A-Za-z0-9_.-])${escaped}($|[^A-Za-z0-9_.-])`).test(input);
  }).map(({ group_id, label, parent_group_id, taxonomy_level }) => ({ groupId: group_id, label, parentGroupId: parent_group_id, taxonomyLevel: taxonomy_level, matchPolicy: 'EXACT_GROUP_ID_LITERAL' }));
}

export function taskTerms(text) {
  return [...new Set(String(text ?? '').toLocaleLowerCase('en-US').match(/[\p{L}\p{N}_-]{3,}/gu) ?? [])]
    .filter((term) => !STOP_TERMS.has(term));
}

/**
 * Deterministic document-analysis ranking for advisory module recommendations.
 * This is not SearchRuntime fusion and its normalized percentages are score
 * shares, not calibrated relevance probabilities.
 */
export function rankDocumentAnalysisRecommendationsV1(rows, queryTerms, topK = 4) {
  const boundedTopK = Math.max(0, Math.min(4, Number.isSafeInteger(topK) ? topK : 4));
  const queryTermCount = new Set((queryTerms ?? []).map((term) => String(term).toLocaleLowerCase('en-US'))).size;
  const coverageScale = Math.max(1, queryTermCount) + 1;
  const scored = (rows ?? []).map((row) => {
    const parserSymbol = row.resolutionProvenance === 'parser_ast' && row.symbolRef;
    const symbolTier = parserSymbol ? (row.symbolRef.is_exported ? 3 : 2) : 1;
    const matchedTermCount = new Set((row.matchedTerms ?? []).map((term) => String(term).toLocaleLowerCase('en-US'))).size;
    const lexicalCoverage = queryTermCount > 0
      ? Math.min(1, matchedTermCount / queryTermCount)
      : 0;
    // Keep symbol tier as the primary ordering signal; lexical coverage only
    // orders candidates within that tier.
    const score = symbolTier + lexicalCoverage / coverageScale;
    return { row, score, symbolTier, lexicalCoverage, matchedTermCount };
  }).sort((a, b) => b.score - a.score ||
    b.matchedTermCount - a.matchedTermCount ||
    String(a.row.sourceRef ?? '').localeCompare(String(b.row.sourceRef ?? '')) ||
    String(a.row.symbolRef?.symbol_name ?? a.row.symbolRef?.name ?? '').localeCompare(String(b.row.symbolRef?.symbol_name ?? b.row.symbolRef?.name ?? '')) ||
    Number(a.row.lineNumber ?? 0) - Number(b.row.lineNumber ?? 0));

  const selected = scored.slice(0, boundedTopK);
  const scoreTotal = selected.reduce((sum, item) => sum + item.score, 0);
  return selected.map((item, index) => ({
    ...item.row,
    documentAnalysisRank: index + 1,
    documentAnalysisRankScore: Number(item.score.toFixed(8)),
    documentAnalysisScoreSharePercent: scoreTotal > 0
      ? Number((item.score / scoreTotal * 100).toFixed(2))
      : 0,
    documentAnalysisSignals: {
      symbolTier: item.symbolTier,
      lexicalCoverage: Number(item.lexicalCoverage.toFixed(6)),
      matchedTermCount: item.matchedTermCount,
      queryTermCount,
    },
    scoreSemantics: 'RELATIVE_DOCUMENT_ANALYSIS_SCORE_SHARE_NOT_CALIBRATED_RELEVANCE_PROBABILITY',
  }));
}

function isWithinRoot(root, candidate) {
  const relative = path.relative(root, candidate);
  return relative !== '' && !relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative);
}

const PARSER_VERSION_V1 = `ts-${ts.version}-py-indent-v1-brace-v1`;
const ANALYSIS_RECIPE_VERSION_V1 = 'atlas.structural-analysis-recipe.v1';
const sourceAnalysisCache = new Map();
const sourceCacheStats = { filesParsed: 0, cacheHits: 0, cacheMisses: 0 };

export function getSourceAnalysisCacheStatsV1() {
  return { ...sourceCacheStats, cacheEntries: sourceAnalysisCache.size };
}

export function clearSourceAnalysisCacheV1() {
  sourceAnalysisCache.clear();
  sourceCacheStats.filesParsed = 0;
  sourceCacheStats.cacheHits = 0;
  sourceCacheStats.cacheMisses = 0;
}

function buildLineByteOffsets(lines) {
  const offsets = new Array(lines.length + 1);
  offsets[0] = 0;
  for (let i = 0; i < lines.length; i += 1) {
    offsets[i + 1] = offsets[i] + Buffer.byteLength(lines[i], 'utf8');
  }
  return offsets;
}

function classifyMatchKindV1(cleanedPath, lineText, symbolEntry, lineNumber) {
  const trimmed = lineText.trim();
  if (!trimmed) return 'unresolved';
  if (symbolEntry && lineNumber === symbolEntry.declarationLine) {
    return symbolEntry.declCategory === 'class_or_interface'
      ? 'declaration_class_or_interface'
      : 'declaration_function';
  }
  if (/^(?:\/\/|\/\*|\*|\*\/|#(?!!\[)|"""|''')/.test(trimmed)) return 'documentation';
  if (/^(?:import\s|export\s+(?:type\s+)?\{.*\}\s+from\s|from\s+\S+\s+import\s|#include\s|use\s+|const\s+\w+\s*=\s*require\()/.test(trimmed)) {
    return 'import_export';
  }
  if (/(?:\.test\.|\.spec\.|\/__tests__\/|test_)/.test(cleanedPath) || /^(?:test|it|describe|assert|expect)\b/.test(trimmed)) {
    return 'test_assertion';
  }
  if (/(?:process\.env|import\.meta\.env|z\.object|CONFIG|Schema\s*=)/.test(trimmed)) {
    return 'configuration';
  }
  return 'module_expression';
}

function buildJsTsDeclarationResolverV1(fileName, text, lineOffsets) {
  const sourceFile = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true);
  const decls = [];
  const lineOf = (pos) => sourceFile.getLineAndCharacterOfPosition(pos).line + 1;
  const utf8ByteAt = (charPos) => {
    const lc = sourceFile.getLineAndCharacterOfPosition(charPos);
    const lineText = text.slice(sourceFile.getPositionOfLineAndCharacter(lc.line, 0), charPos);
    return (lineOffsets[lc.line] ?? 0) + Buffer.byteLength(lineText, 'utf8');
  };

  function hasExportModifier(node) {
    return Boolean(node?.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword || modifier.kind === ts.SyntaxKind.DefaultKeyword));
  }

  function pushDecl(name, spanNode, nameNode = spanNode, declCategory = 'function', nodeKind = 'Unknown', isExported = false) {
    if (!name) return;
    const startChar = spanNode.getStart(sourceFile);
    const endChar = spanNode.getEnd();
    const startLine = lineOf(startChar);
    const endLine = lineOf(endChar);
    const declarationLine = lineOf(nameNode.getStart(sourceFile));
    const byteStart = utf8ByteAt(startChar);
    const byteEnd = utf8ByteAt(endChar);
    decls.push({
      name,
      declarationLine,
      startLine,
      endLine,
      span: endLine - startLine,
      byteStart,
      byteEnd,
      declCategory,
      nodeKind,
      isExported,
    });
  }

  function visit(node, className = null, exportedAncestor = false) {
    let nextClass = className;
    const nextExportedAncestor = exportedAncestor || hasExportModifier(node);
    if (
      (ts.isClassDeclaration(node) ||
        ts.isInterfaceDeclaration(node) ||
        ts.isTypeAliasDeclaration(node) ||
        ts.isEnumDeclaration(node)) &&
      node.name &&
      ts.isIdentifier(node.name)
    ) {
      pushDecl(node.name.text, node, node.name, 'class_or_interface', ts.SyntaxKind[node.kind], nextExportedAncestor);
      if (ts.isClassDeclaration(node)) nextClass = node.name.text;
    } else if (ts.isFunctionDeclaration(node) && node.name && ts.isIdentifier(node.name)) {
      pushDecl(node.name.text, node, node.name, 'function', ts.SyntaxKind[node.kind], nextExportedAncestor);
    } else if (
      (ts.isMethodDeclaration(node) || ts.isGetAccessorDeclaration(node) || ts.isSetAccessorDeclaration(node)) &&
      node.name &&
      (ts.isIdentifier(node.name) || ts.isStringLiteral(node.name) || ts.isPrivateIdentifier(node.name))
    ) {
      const memberName = node.name.text;
      pushDecl(className ? `${className}.${memberName}` : memberName, node, node.name, 'function', ts.SyntaxKind[node.kind], nextExportedAncestor);
    } else if (
      ts.isVariableStatement(node) &&
      node.declarationList.declarations.length === 1
    ) {
      const decl = node.declarationList.declarations[0];
      if (
        ts.isIdentifier(decl.name) &&
        decl.initializer &&
        (ts.isArrowFunction(decl.initializer) ||
          ts.isFunctionExpression(decl.initializer) ||
          node.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword))
      ) {
        pushDecl(decl.name.text, node, decl.name, 'function', 'VariableStatement', nextExportedAncestor || hasExportModifier(node));
      }
    } else if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.initializer &&
      (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer))
    ) {
      pushDecl(node.name.text, node, node.name, 'function', 'VariableDeclaration', nextExportedAncestor);
    }
    ts.forEachChild(node, (child) => visit(child, nextClass, nextExportedAncestor));
  }

  visit(sourceFile);
  decls.sort((a, b) => a.byteStart - b.byteStart || (a.byteEnd - a.byteStart) - (b.byteEnd - b.byteStart));
  return {
    provenance: 'parser_ast',
    declarations: decls,
    resolveAtByte(bytePos) {
      // Binary search upper bound on byteStart, then scan backward for innermost covering interval
      let lo = 0;
      let hi = decls.length - 1;
      let idx = -1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (decls[mid].byteStart <= bytePos) {
          idx = mid;
          lo = mid + 1;
        } else {
          hi = mid - 1;
        }
      }
      let best = null;
      for (let i = idx; i >= 0; i -= 1) {
        const d = decls[i];
        if (bytePos >= d.byteStart && bytePos < d.byteEnd) {
          if (!best || (d.byteEnd - d.byteStart) < (best.byteEnd - best.byteStart)) best = d;
        }
      }
      return best;
    },
  };
}

function buildPythonDeclarationResolverV1(lines, lineOffsets) {
  const lineSymbols = new Array(lines.length).fill(null);
  const stack = [];
  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i].replace(/\r?\n$/, '');
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('#')) {
      if (stack.length) {
        lineSymbols[i] = stack[stack.length - 1];
      }
      continue;
    }
    const indent = raw.length - raw.trimStart().length;
    while (stack.length && indent <= stack[stack.length - 1].indent) {
      const popped = stack.pop();
      popped.byteEnd = lineOffsets[i];
    }
    const match = raw.match(PY_DECLARATION);
    if (match) {
      const name = match[2];
      const isClass = /^\s*class\b/.test(raw);
      const parentClass = [...stack].reverse().find((item) => item.isClass);
      const qualifiedName = !isClass && parentClass ? `${parentClass.name}.${name}` : name;
      stack.push({
        indent,
        name: qualifiedName,
        declarationLine: i + 1,
        isClass,
        declCategory: isClass ? 'class_or_interface' : 'function',
        byteStart: lineOffsets[i],
        byteEnd: lineOffsets[lines.length],
      });
    }
    if (stack.length) {
      lineSymbols[i] = stack[stack.length - 1];
    }
  }
  return {
    provenance: 'heuristic_scope',
    resolveAtLine(lineNumber) {
      return lineSymbols[lineNumber - 1] ?? null;
    },
  };
}

function buildBraceDeclarationResolverV1(lines, lineOffsets) {
  const lineSymbols = new Array(lines.length).fill(null);
  const stack = [];
  let braceDepth = 0;
  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i].replace(/\r?\n$/, '');
    const declMatch = raw.match(BRACE_FUNC_DECLARATION) ?? raw.match(SYMBOL_DECLARATION);
    const declName = declMatch ? (declMatch[1] || declMatch[2] || declMatch[3]) : null;
    if (declName && !/^(if|for|while|switch|catch|return|sizeof|else)$/.test(declName)) {
      const isClassLike = /\b(?:class|struct|enum|trait|interface|impl)\b/.test(raw);
      stack.push({
        depth: braceDepth,
        name: declName,
        declarationLine: i + 1,
        declCategory: isClassLike ? 'class_or_interface' : 'function',
        byteStart: lineOffsets[i],
        byteEnd: lineOffsets[lines.length],
      });
    }
    if (stack.length) {
      lineSymbols[i] = stack[stack.length - 1];
    }
    const opens = (raw.match(/\{/g) || []).length;
    const closes = (raw.match(/\}/g) || []).length;
    braceDepth = Math.max(0, braceDepth + opens - closes);
    while (stack.length && braceDepth <= stack[stack.length - 1].depth && closes > 0) {
      const popped = stack.pop();
      popped.byteEnd = lineOffsets[i + 1];
    }
  }
  return {
    provenance: 'heuristic_scope',
    resolveAtLine(lineNumber) {
      return lineSymbols[lineNumber - 1] ?? null;
    },
  };
}

function getOrBuildSourceAnalysisV1(actual, ext, bytes, text) {
  const fileSha256 = `sha256:${hash(bytes)}`;
  const cacheKey = `${fileSha256}|${ext}|${PARSER_VERSION_V1}|${ANALYSIS_RECIPE_VERSION_V1}`;
  const cached = sourceAnalysisCache.get(cacheKey);
  if (cached) {
    sourceCacheStats.cacheHits += 1;
    return cached;
  }
  sourceCacheStats.cacheMisses += 1;
  sourceCacheStats.filesParsed += 1;
  const lines = text.split(/(?<=\n)/);
  const lineOffsets = buildLineByteOffsets(lines);
  const lowerLines = lines.map((l) => l.replace(/\r?\n$/, '').toLocaleLowerCase('en-US'));
  const resolver = JS_TS_EXTENSIONS.has(ext)
    ? buildJsTsDeclarationResolverV1(actual, text, lineOffsets)
    : ext === '.py'
      ? buildPythonDeclarationResolverV1(lines, lineOffsets)
      : BRACE_LANG_EXTENSIONS.has(ext)
        ? buildBraceDeclarationResolverV1(lines, lineOffsets)
        : { provenance: 'unresolved', resolveAtLine: () => null };
  const entry = { fileSha256, lines, lineOffsets, lowerLines, resolver, ext };
  sourceAnalysisCache.set(cacheKey, entry);
  return entry;
}

export async function readCodeRecommendationV1(root, sourceRef, queryTerms, topicIds) {
  const cleaned = String(sourceRef ?? '').replace(/^workspace:/, '');
  if (!cleaned || /^https?:/i.test(cleaned) || path.isAbsolute(cleaned)) return null;
  const absolute = path.resolve(root, cleaned);
  const ext = path.extname(absolute).toLowerCase();
  if (!isWithinRoot(root, absolute) || !SOURCE_CODE_EXTENSIONS.has(ext)) return null;
  let actual;
  try { actual = await realpath(absolute); } catch { return null; }
  const realRoot = await realpath(root);
  if (!isWithinRoot(realRoot, actual)) return null;
  const bytes = await readFile(actual);
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return null; }
  const { fileSha256, lines, lineOffsets, lowerLines, resolver } = getOrBuildSourceAnalysisV1(actual, ext, bytes, text);
  const hits = [];
  for (let index = 0; index < lines.length; index += 1) {
    const fullLine = lines[index];
    const line = fullLine.replace(/\r?\n$/, '');
    const lower = lowerLines[index];
    const matchedTerms = queryTerms.filter((term) => new RegExp(`(^|[^\\p{L}\\p{N}_])${String(term).toLocaleLowerCase('en-US').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\p{L}\\p{N}_])`, 'u').test(lower));
    if (matchedTerms.length) {
      const startByte = lineOffsets[index];
      const endByte = lineOffsets[index + 1];
      const lineBytes = bytes.subarray(startByte, endByte);
      const resolvedDecl = resolver.resolveAtByte
        ? resolver.resolveAtByte(startByte)
        : resolver.resolveAtLine(index + 1);
      const directDeclaration = !resolvedDecl ? line.match(SYMBOL_DECLARATION) : null;
      const declEntry = resolvedDecl ?? (directDeclaration
        ? { name: directDeclaration[1], declarationLine: index + 1, byteStart: startByte, byteEnd: endByte, declCategory: 'function' }
        : null);
      const resolutionProvenance = resolvedDecl
        ? resolver.provenance
        : (directDeclaration ? 'heuristic_scope' : 'unresolved');
      const declarationByteSpan = declEntry ? [declEntry.byteStart, declEntry.byteEnd] : null;
      const symbolRef = declEntry ? {
        symbol_id: null,
        symbol_name: declEntry.name,
        node_kind: declEntry.nodeKind ?? (declEntry.declCategory === 'class_or_interface' ? 'Declaration' : 'Function'),
        is_exported: Boolean(declEntry.isExported),
        byte_start: declEntry.byteStart,
        byte_end: declEntry.byteEnd,
        name: declEntry.name,
        declarationLine: declEntry.declarationLine,
      } : null;
      // A parser-local fingerprint is not a registered canonical symbol identity.
      const canonicalSymbolVersionId = null;
      const symbolBound = Boolean(symbolRef);
      hits.push({
        sourceRef: cleaned,
        localByteReadback: 'CURRENT_FILE_BYTES_HASHED_NOT_ADMITTED_SOURCE_REVISION',
        fileSha256,
        lineNumber: index + 1,
        byteSpan: { startByte, endByte },
        lineSha256: `sha256:${hash(lineBytes)}`,
        matchedTerms,
        relatedOkfTopicIds: topicIds,
        symbolRef,
        matchKind: classifyMatchKindV1(cleaned, line, declEntry, index + 1),
        resolutionProvenance,
        enclosingSymbolRef: symbolRef?.name ?? null,
        canonicalSymbolVersionId,
        declarationByteSpan,
        overlappingChunkIds: [],
        recommendationKind: symbolBound ? 'DECLARATION_CANDIDATE' : 'MODULE_CANDIDATE',
      });
    }
  }
  return hits.length ? { sourceRef: cleaned, fileSha256, hits } : null;
}
