/**
 * Exact Byte-Span AST-to-Chunk Alignment & AST-Aware EG2 Codebase Traversal (v1).
 *
 * Implements:
 *  - Exact UTF-8 byte-span overlap O = max(0, min(a_e, c_e) - max(a_s, c_s)),
 *    symbolCoverage = O / (a_e - a_s), chunkCoverage = O / (c_e - c_s)
 *    strictly gated on matching `sourceRevision` (never path-only).
 *  - Isolated challenger input recipe `semantic_768_eg2_ast_context_v1`
 *    (never overwrites or aliases canonical `semantic_768_eg2_trt_rtx_v1`).
 *  - Bounded 1-2 hop AST-aware codebase traversal seeded by EG2 chunks,
 *    preserving explicit `featureAvailabilityMask` (missing scores stay `null`).
 */

import { createHash } from 'node:crypto';
import { z } from 'zod';

export const EG2_CANONICAL_REPRESENTATION_ID_V1 = 'semantic_768_eg2_trt_rtx_v1' as const;
export const EG2_AST_CONTEXT_CHALLENGER_REP_ID_V1 = 'semantic_768_eg2_ast_context_v1' as const;
export const AST_EG2_TRAVERSAL_SCHEMA_V1 = 'atlas.ast-eg2-span-traversal.v1' as const;

const SHA256_REV_RE = /^sha256:[a-f0-9]{64}$/;

export const ByteSpanV1Schema = z.object({
  startByte: z.number().int().nonnegative(),
  endByte: z.number().int().positive(),
}).refine((s) => s.endByte > s.startByte, 'BYTE_SPAN_EMPTY_OR_INVERTED');

export interface AstNodeSpanV1 {
  readonly treeNodeId: string;
  readonly sourceRef: string;
  readonly sourceRevision: string;
  readonly sourceContentSha256: string;
  readonly nodeKind: string;
  readonly qualifiedSymbol: string;
  readonly startByte: number;
  readonly endByte: number;
  readonly imports?: readonly string[];
  readonly calls?: readonly string[];
}

export interface Eg2ChunkSpanV1 {
  readonly chunkId: string;
  readonly sourceRef: string;
  readonly sourceRevision: string;
  readonly sourceContentSha256: string;
  readonly startByte: number;
  readonly endByte: number;
  readonly language: string;
  readonly domain: string;
  readonly eg2CosineScore: number | null;
  readonly bm25Score?: number | null;
}

/** Captured bytes supplied by the source reader for this revision. */
export interface AstEg2SourceReadbackV1 {
  readonly sourceRef: string;
  readonly sourceRevision: string;
  readonly bytes: Uint8Array;
}

function verifyAstEg2SourceReadbacksV1(
  readbacks: readonly AstEg2SourceReadbackV1[],
  spans: readonly (AstNodeSpanV1 | Eg2ChunkSpanV1)[],
): void {
  const sources = new Map<string, { bytes: Uint8Array; sha256: string }>();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  for (const source of readbacks) {
    const key = `${source.sourceRef}\0${source.sourceRevision}`;
    if (!source.sourceRef || !SHA256_REV_RE.test(source.sourceRevision) || sources.has(key)) {
      throw new Error('AST_EG2_SOURCE_READBACK_INVALID');
    }
    try { decoder.decode(source.bytes); } catch { throw new Error('AST_EG2_SOURCE_UTF8_INVALID'); }
    sources.set(key, {
      bytes: source.bytes,
      sha256: createHash('sha256').update(source.bytes).digest('hex'),
    });
  }
  for (const span of spans) {
    const source = sources.get(`${span.sourceRef}\0${span.sourceRevision}`);
    if (!source || !/^[a-f0-9]{64}$/.test(span.sourceContentSha256)
      || source.sha256 !== span.sourceContentSha256) {
      throw new Error('AST_EG2_SOURCE_HASH_MISMATCH');
    }
    if (!Number.isSafeInteger(span.startByte) || !Number.isSafeInteger(span.endByte)
      || span.startByte < 0 || span.endByte <= span.startByte || span.endByte > source.bytes.length) {
      throw new Error('AST_EG2_SOURCE_SPAN_INVALID');
    }
    try { decoder.decode(source.bytes.subarray(span.startByte, span.endByte)); }
    catch { throw new Error('AST_EG2_SOURCE_SPAN_UTF8_INVALID'); }
  }
}

export interface AstChunkOverlapV1 {
  readonly treeNodeId: string;
  readonly chunkId: string;
  readonly overlapBytes: number;
  readonly symbolCoverage: number;
  readonly chunkCoverage: number;
  readonly exactRevisionMatched: true;
}

export interface Eg2AstContextInputEnvelopeV1 {
  readonly schema: 'atlas.eg2-ast-context-input.v1';
  readonly representationId: typeof EG2_AST_CONTEXT_CHALLENGER_REP_ID_V1;
  readonly chunkId: string;
  readonly sourceRef: string;
  readonly sourceRevision: string;
  readonly promptText: string;
  readonly inputSha256: string;
  readonly canonicalAuthority: false;
}

export interface AstAwareTraversalNodeV1 {
  readonly chunkId: string;
  readonly sourceRef: string;
  readonly sourceRevision: string;
  readonly depth: number;
  readonly viaRelation: string | null;
  readonly matchedSymbols: readonly string[];
  readonly maxSymbolCoverage: number | null;
  readonly maxChunkCoverage: number | null;
  readonly scores: {
    readonly eg2Cosine: number | null;
    readonly bm25: number | null;
  };
  readonly availabilityMask: {
    readonly hasEg2: boolean;
    readonly hasBm25: boolean;
    readonly hasAst: boolean;
  };
}

export interface AstAwareTraversalResultV1 {
  readonly schema: typeof AST_EG2_TRAVERSAL_SCHEMA_V1;
  readonly authority: 'PROPOSAL_ONLY';
  readonly canonicalAuthority: false;
  readonly writesPerformed: false;
  readonly maxHops: 1 | 2;
  readonly seedCount: number;
  readonly nodes: readonly AstAwareTraversalNodeV1[];
  readonly resultChecksum: string;
}

export function computeAstChunkByteOverlapV1(
  ast: Pick<AstNodeSpanV1, 'treeNodeId' | 'sourceRef' | 'sourceRevision' | 'startByte' | 'endByte'>,
  chunk: Pick<Eg2ChunkSpanV1, 'chunkId' | 'sourceRef' | 'sourceRevision' | 'startByte' | 'endByte'>,
): AstChunkOverlapV1 | null {
  if (!SHA256_REV_RE.test(ast.sourceRevision) || !SHA256_REV_RE.test(chunk.sourceRevision)) {
    return null;
  }
  if (ast.sourceRef !== chunk.sourceRef || ast.sourceRevision !== chunk.sourceRevision) {
    return null;
  }
  ByteSpanV1Schema.parse({ startByte: ast.startByte, endByte: ast.endByte });
  ByteSpanV1Schema.parse({ startByte: chunk.startByte, endByte: chunk.endByte });

  const overlapBytes = Math.max(0, Math.min(ast.endByte, chunk.endByte) - Math.max(ast.startByte, chunk.startByte));
  if (overlapBytes === 0) return null;

  const astLen = ast.endByte - ast.startByte;
  const chunkLen = chunk.endByte - chunk.startByte;
  return {
    treeNodeId: ast.treeNodeId,
    chunkId: chunk.chunkId,
    overlapBytes,
    symbolCoverage: Number((overlapBytes / astLen).toFixed(6)),
    chunkCoverage: Number((overlapBytes / chunkLen).toFixed(6)),
    exactRevisionMatched: true,
  };
}

export function buildEg2AstContextInputV1(input: {
  chunkId: string;
  sourceRef: string;
  sourceRevision: string;
  language: string;
  domain: string;
  symbol?: string | null;
  kind?: string | null;
  imports?: readonly string[];
  ontologyIds?: readonly string[];
  sourceText: string;
}): Eg2AstContextInputEnvelopeV1 {
  if (!SHA256_REV_RE.test(input.sourceRevision)) {
    throw new Error('EG2_AST_CONTEXT_UNQUALIFIED_SOURCE_REVISION');
  }
  const importsLine = (input.imports ?? []).map((s) => s.trim()).filter(Boolean).join(', ') || 'none';
  const conceptsLine = (input.ontologyIds ?? []).map((s) => s.trim()).filter(Boolean).join(', ') || 'none';
  const promptText = [
    `LANGUAGE: ${input.language.trim() || 'unknown'}`,
    `DOMAIN: ${input.domain.trim() || 'unassigned'}`,
    `FILE: ${input.sourceRef.trim()}`,
    `SYMBOL: ${input.symbol?.trim() || 'module'}`,
    `KIND: ${input.kind?.trim() || 'chunk'}`,
    `IMPORTS: ${importsLine}`,
    `CONCEPTS: ${conceptsLine}`,
    'SOURCE:',
    input.sourceText,
  ].join('\n');

  const inputSha256 = `sha256:${createHash('sha256').update(promptText, 'utf8').digest('hex')}`;
  return {
    schema: 'atlas.eg2-ast-context-input.v1',
    representationId: EG2_AST_CONTEXT_CHALLENGER_REP_ID_V1,
    chunkId: input.chunkId,
    sourceRef: input.sourceRef,
    sourceRevision: input.sourceRevision,
    promptText,
    inputSha256,
    canonicalAuthority: false,
  };
}

export function traverseAstAwareEg2ChunksV1(input: {
  seedChunks: readonly Eg2ChunkSpanV1[];
  corpusChunks: readonly Eg2ChunkSpanV1[];
  astNodes: readonly AstNodeSpanV1[];
  sourceReadbacks: readonly AstEg2SourceReadbackV1[];
  edges?: readonly { fromChunkId: string; toChunkId: string; relation: string }[];
  maxHops?: 1 | 2;
  limit?: number;
}): AstAwareTraversalResultV1 {
  verifyAstEg2SourceReadbacksV1(input.sourceReadbacks, [
    ...input.corpusChunks, ...input.seedChunks, ...input.astNodes,
  ]);
  const maxHops: 1 | 2 = input.maxHops ?? 2;
  const limit = Math.max(1, input.limit ?? 32);

  const chunkById = new Map<string, Eg2ChunkSpanV1>();
  for (const ch of [...input.corpusChunks, ...input.seedChunks]) {
    chunkById.set(ch.chunkId, ch);
  }

  const astBySource = new Map<string, AstNodeSpanV1[]>();
  for (const node of input.astNodes) {
    const key = `${node.sourceRef}\0${node.sourceRevision}`;
    const list = astBySource.get(key) ?? [];
    list.push(node);
    astBySource.set(key, list);
  }

  const adj = new Map<string, Array<{ toChunkId: string; relation: string }>>();
  for (const edge of input.edges ?? []) {
    const list = adj.get(edge.fromChunkId) ?? [];
    list.push({ toChunkId: edge.toChunkId, relation: edge.relation });
    adj.set(edge.fromChunkId, list);
  }

  const visited = new Set<string>();
  const nodes: AstAwareTraversalNodeV1[] = [];
  const queue: Array<{ chunkId: string; depth: number; viaRelation: string | null }> = [];

  for (const seed of input.seedChunks) {
    if (!visited.has(seed.chunkId)) {
      visited.add(seed.chunkId);
      queue.push({ chunkId: seed.chunkId, depth: 0, viaRelation: null });
    }
  }

  while (queue.length > 0 && nodes.length < limit) {
    const cur = queue.shift()!;
    const chunk = chunkById.get(cur.chunkId);
    if (!chunk) continue;

    const candidates = astBySource.get(`${chunk.sourceRef}\0${chunk.sourceRevision}`) ?? [];
    const overlaps: Array<{ symbol: string; overlap: AstChunkOverlapV1 }> = [];
    for (const ast of candidates) {
      const ov = computeAstChunkByteOverlapV1(ast, chunk);
      if (ov) overlaps.push({ symbol: ast.qualifiedSymbol, overlap: ov });
    }

    const matchedSymbols = [...new Set(overlaps.map((o) => o.symbol))].sort();
    const maxSymbolCoverage = overlaps.length
      ? Math.max(...overlaps.map((o) => o.overlap.symbolCoverage))
      : null;
    const maxChunkCoverage = overlaps.length
      ? Math.max(...overlaps.map((o) => o.overlap.chunkCoverage))
      : null;

    nodes.push({
      chunkId: chunk.chunkId,
      sourceRef: chunk.sourceRef,
      sourceRevision: chunk.sourceRevision,
      depth: cur.depth,
      viaRelation: cur.viaRelation,
      matchedSymbols,
      maxSymbolCoverage,
      maxChunkCoverage,
      scores: {
        eg2Cosine: chunk.eg2CosineScore,
        bm25: chunk.bm25Score ?? null,
      },
      availabilityMask: {
        hasEg2: chunk.eg2CosineScore !== null,
        hasBm25: chunk.bm25Score !== undefined && chunk.bm25Score !== null,
        hasAst: matchedSymbols.length > 0,
      },
    });

    if (cur.depth < maxHops) {
      const neighbors = (adj.get(cur.chunkId) ?? []).slice().sort((a, b) => a.toChunkId.localeCompare(b.toChunkId));
      for (const next of neighbors) {
        if (!visited.has(next.toChunkId)) {
          visited.add(next.toChunkId);
          queue.push({ chunkId: next.toChunkId, depth: cur.depth + 1, viaRelation: next.relation });
        }
      }
    }
  }

  const base = {
    schema: AST_EG2_TRAVERSAL_SCHEMA_V1,
    authority: 'PROPOSAL_ONLY' as const,
    canonicalAuthority: false as const,
    writesPerformed: false as const,
    maxHops,
    seedCount: input.seedChunks.length,
    nodes,
  };
  return {
    ...base,
    resultChecksum: `sha256:${createHash('sha256').update(JSON.stringify(base), 'utf8').digest('hex')}`,
  };
}
