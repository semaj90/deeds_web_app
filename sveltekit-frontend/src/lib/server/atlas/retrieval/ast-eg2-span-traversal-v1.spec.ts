import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import {
  buildEg2AstContextInputV1,
  computeAstChunkByteOverlapV1,
  EG2_AST_CONTEXT_CHALLENGER_REP_ID_V1,
  traverseAstAwareEg2ChunksV1,
} from './ast-eg2-span-traversal-v1.js';

const REV_A = `sha256:${'a'.repeat(64)}`;
const REV_B = `sha256:${'b'.repeat(64)}`;

describe('ast-eg2-span-traversal-v1', () => {
  it('computes exact byte overlap and refuses path-only mismatched revisions', () => {
    const ov = computeAstChunkByteOverlapV1(
      { treeNodeId: 'tn-1', sourceRef: 'src/a.ts', sourceRevision: REV_A, startByte: 100, endByte: 200 },
      { chunkId: 'ck-1', sourceRef: 'src/a.ts', sourceRevision: REV_A, startByte: 150, endByte: 350 },
    );
    expect(ov).toEqual({
      treeNodeId: 'tn-1',
      chunkId: 'ck-1',
      overlapBytes: 50,
      symbolCoverage: 0.5,
      chunkCoverage: 0.25,
      exactRevisionMatched: true,
    });

    const mismatch = computeAstChunkByteOverlapV1(
      { treeNodeId: 'tn-1', sourceRef: 'src/a.ts', sourceRevision: REV_A, startByte: 100, endByte: 200 },
      { chunkId: 'ck-1', sourceRef: 'src/a.ts', sourceRevision: REV_B, startByte: 150, endByte: 350 },
    );
    expect(mismatch).toBeNull();
  });

  it('builds isolated semantic_768_eg2_ast_context_v1 input envelopes with deterministic SHA-256', () => {
    const env = buildEg2AstContextInputV1({
      chunkId: 'ck-1',
      sourceRef: 'python/pagerank.py',
      sourceRevision: REV_A,
      language: 'python',
      domain: 'graph',
      symbol: 'compare_pagerank_v2',
      kind: 'function',
      imports: ['networkx', 'cugraph'],
      ontologyIds: ['ATLASPLAT:cuda', 'ATLASDOM:graph'],
      sourceText: 'def compare_pagerank_v2(): pass',
    });
    expect(env.representationId).toBe(EG2_AST_CONTEXT_CHALLENGER_REP_ID_V1);
    expect(env.canonicalAuthority).toBe(false);
    expect(env.inputSha256).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(env.promptText).toContain('SYMBOL: compare_pagerank_v2');
    expect(env.promptText).toContain('IMPORTS: networkx, cugraph');
  });

  it('traverses EG2 seed chunks with exact AST span joins and explicit availability masks', () => {
    const bytes = Buffer.from('x'.repeat(200));
    const sourceContentSha256 = createHash('sha256').update(bytes).digest('hex');
    const seed = {
      chunkId: 'ck-seed',
      sourceRef: 'src/runtime.ts',
      sourceRevision: REV_A,
      sourceContentSha256,
      startByte: 0,
      endByte: 200,
      language: 'typescript',
      domain: 'retrieval',
      eg2CosineScore: 0.91,
      bm25Score: 14.2,
    };
    const neighbor = {
      chunkId: 'ck-hop1',
      sourceRef: 'src/helper.ts',
      sourceRevision: REV_A,
      sourceContentSha256,
      startByte: 0,
      endByte: 100,
      language: 'typescript',
      domain: 'retrieval',
      eg2CosineScore: null,
      bm25Score: null,
    };
    const res = traverseAstAwareEg2ChunksV1({
      seedChunks: [seed],
      corpusChunks: [seed, neighbor],
      sourceReadbacks: [
        { sourceRef: seed.sourceRef, sourceRevision: REV_A, bytes },
        { sourceRef: neighbor.sourceRef, sourceRevision: REV_A, bytes },
      ],
      astNodes: [
        {
          treeNodeId: 'tn-seed',
          sourceRef: 'src/runtime.ts',
          sourceRevision: REV_A,
          sourceContentSha256,
          nodeKind: 'function',
          qualifiedSymbol: 'createSearchRuntime',
          startByte: 20,
          endByte: 120,
        },
      ],
      edges: [{ fromChunkId: 'ck-seed', toChunkId: 'ck-hop1', relation: 'IMPORTS_MODULE' }],
      maxHops: 2,
      limit: 10,
    });

    expect(res.authority).toBe('PROPOSAL_ONLY');
    expect(res.writesPerformed).toBe(false);
    expect(res.nodes).toHaveLength(2);
    expect(res.nodes[0].matchedSymbols).toEqual(['createSearchRuntime']);
    expect(res.nodes[0].maxSymbolCoverage).toBe(1);
    expect(res.nodes[0].maxChunkCoverage).toBe(0.5);
    expect(res.nodes[0].availabilityMask).toEqual({ hasEg2: true, hasBm25: true, hasAst: true });
    expect(res.nodes[1].depth).toBe(1);
    expect(res.nodes[1].viaRelation).toBe('IMPORTS_MODULE');
    expect(res.nodes[1].scores.eg2Cosine).toBeNull();
    expect(res.nodes[1].availabilityMask).toEqual({ hasEg2: false, hasBm25: false, hasAst: false });
  });

  it('rejects stale bytes, missing readbacks and split UTF-8 spans before traversal', () => {
    const bytes = Buffer.from('éx', 'utf8');
    const sourceContentSha256 = createHash('sha256').update(bytes).digest('hex');
    const chunk = {
      chunkId: 'c', sourceRef: 'a.ts', sourceRevision: REV_A, sourceContentSha256,
      startByte: 0, endByte: 2, language: 'typescript', domain: 'test', eg2CosineScore: null,
    };
    const input = {
      seedChunks: [chunk], corpusChunks: [], astNodes: [],
      sourceReadbacks: [{ sourceRef: 'a.ts', sourceRevision: REV_A, bytes }],
    };
    expect(traverseAstAwareEg2ChunksV1(input).nodes).toHaveLength(1);
    expect(() => traverseAstAwareEg2ChunksV1({ ...input, sourceReadbacks: [] }))
      .toThrow('AST_EG2_SOURCE_HASH_MISMATCH');
    expect(() => traverseAstAwareEg2ChunksV1({
      ...input, sourceReadbacks: [{ ...input.sourceReadbacks[0], bytes: Buffer.from('abc') }],
    })).toThrow('AST_EG2_SOURCE_HASH_MISMATCH');
    expect(() => traverseAstAwareEg2ChunksV1({
      ...input, seedChunks: [{ ...chunk, startByte: 1 }],
    })).toThrow('AST_EG2_SOURCE_SPAN_UTF8_INVALID');
    expect(() => traverseAstAwareEg2ChunksV1({
      ...input, seedChunks: [{ ...chunk, endByte: 4 }],
    })).toThrow('AST_EG2_SOURCE_SPAN_INVALID');
  });
});
