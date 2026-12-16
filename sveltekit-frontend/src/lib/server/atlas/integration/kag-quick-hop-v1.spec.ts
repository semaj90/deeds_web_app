import { describe, expect, it } from 'vitest';
import {
  alignKagQuickHopWithManifold4V1,
  createPostgresKagQuickHopReaderV1,
  executeKagQuickHopV1,
  quickHopEvidenceByTargetV1,
  runKagQuickHopV1,
} from './kag-quick-hop-v1.js';
import type { Manifold4Node } from '../topology/manifold4-traversal-v1.js';
import { createHyperedgeV1, type HyperedgeV1 } from '../../graph/hyperedge-contract.js';

const edge = (id: string, a: string, b: string, predicate = 'RELATED') => ({
  ...createHyperedgeV1({ predicate, participants: [{ canonicalId: a, role: 'from', ordinal: 0 }, { canonicalId: b, role: 'to', ordinal: 1 }], evidenceRefs: [`evidence:${id}`], workspaceRevision: 'ws-1', graphRevision: 'graph-1', sourceRevision: 'src-1', producerRevision: 'test-1' }),
  hyperedgeId: id,
}) as HyperedgeV1;

describe('bounded KAG quick-hop', () => {
  it('attributes each traversed relation only to its reached target', () => {
    expect(quickHopEvidenceByTargetV1([
      { hyperedgeId: 'edge-b', predicate: 'CALLS', fromCanonicalId: 'seed', toCanonicalId: 'target-b', fromRole: 'caller', toRole: 'callee', depth: 1, score: 1 },
      { hyperedgeId: 'edge-a', predicate: 'IMPORTS', fromCanonicalId: 'seed', toCanonicalId: 'target-a', fromRole: 'importer', toRole: 'module', depth: 1, score: 1 },
      { hyperedgeId: 'edge-b', predicate: 'CALLS', fromCanonicalId: 'other', toCanonicalId: 'target-b', fromRole: 'caller', toRole: 'callee', depth: 2, score: 1 },
    ])).toEqual(new Map([
      ['target-a', ['edge-a']],
      ['target-b', ['edge-b']],
    ]));
  });

  it('preserves a multi-participant fact without clique expansion', () => {
    const result = runKagQuickHopV1({ seedCanonicalIds: ['a'], workspaceRevision: 'ws-1', graphRevision: 'graph-1', hyperedges: [{
      ...edge('edge-1', 'a', 'b'), participants: [{ canonicalId: 'a', role: 'requirement', ordinal: 0 }, { canonicalId: 'b', role: 'symbol', ordinal: 1 }, { canonicalId: 'c', role: 'test', ordinal: 2 }],
    }] });
    expect(result.visitedHyperedgeIds).toEqual(['edge-1']);
    expect(result.paths).toHaveLength(2);
    expect(result.paths.map((path) => path.toCanonicalId)).toEqual(['b', 'c']);
    expect(result.evidenceRefs).toEqual(['evidence:edge-1']);
  });

  it('filters revisions and enforces depth/frontier/edge budgets', () => {
    const result = runKagQuickHopV1({ seedCanonicalIds: ['a'], workspaceRevision: 'ws-1', graphRevision: 'graph-1', maxDepth: 1, maxFrontier: 1, maxHyperedges: 1, hyperedges: [edge('edge-1', 'a', 'b'), { ...edge('stale', 'a', 'stale'), workspaceRevision: 'old' }] });
    expect(result.visitedCanonicalIds).toEqual(['a', 'b']);
    expect(result.visitedHyperedgeIds).toEqual(['edge-1']);
    expect(result.paths).toHaveLength(1);
    expect(result.checksum).toMatch(/^[a-f0-9]{64}$/);
  });

  it('rejects missing revision authority', () => {
    expect(() => runKagQuickHopV1({ seedCanonicalIds: ['a'], workspaceRevision: '', graphRevision: 'graph-1', hyperedges: [] })).toThrow('WORKSPACE_REVISION_REQUIRED');
  });

  it('coordinates bounded reader pages and rejects a stale reader result', async () => {
    const calls: string[][] = [];
    const result = await executeKagQuickHopV1({ seedCanonicalIds: ['a'], workspaceRevision: 'ws-1', graphRevision: 'graph-1', maxDepth: 2 }, {
      readHyperedges: async (ids) => { calls.push([...ids]); return calls.length === 1 ? [edge('edge-1', 'a', 'b')] : []; },
    });
    expect(calls).toEqual([['a'], ['b']]);
    expect(result.visitedHyperedgeIds).toEqual(['edge-1']);
    await expect(executeKagQuickHopV1({ seedCanonicalIds: ['a'], workspaceRevision: 'ws-1', graphRevision: 'graph-1' }, {
      readHyperedges: async () => [{ ...edge('stale', 'a', 'b'), graphRevision: 'old' }],
    })).rejects.toThrow('READER_REVISION_MISMATCH');
  });

  it('exposes a side-effect-free production reader composition point', async () => {
    const reader = await createPostgresKagQuickHopReaderV1();
    expect(typeof reader.readHyperedges).toBe('function');
  });

  it('aligns bounded KAG quick-hop receipts with 4D topology manifold traversal and workstation source_ref grouping', () => {
    const receipt = runKagQuickHopV1({
      seedCanonicalIds: ['a'],
      workspaceRevision: 'ws-1',
      graphRevision: 'graph-1',
      hyperedges: [edge('edge-1', 'a', 'b'), edge('edge-2', 'b', 'c')],
    });
    const nodes: Record<string, Manifold4Node> = {
      a: {
        id: 'a', ordinal: 0, sourceRef: 'src/a.ts#chunk-0', filePath: 'src\\a.ts',
        sourceRevision: 'sha256:rev-a', workspaceRevision: 'ws-1', coords: [2, 3, 0.1, 0.9], gradeScore: 0.9,
      },
      b: {
        id: 'b', ordinal: 1, sourceRef: 'src/b.ts#chunk-1', filePath: 'src/b.ts',
        sourceRevision: 'sha256:rev-b', workspaceRevision: 'ws-1', coords: [2.2, 3.1, 0.15, 0.85], gradeScore: 0.85,
      },
      c: {
        id: 'c', ordinal: 2, sourceRef: 'src/c.ts#chunk-2', filePath: 'src/c.ts',
        sourceRevision: 'sha256:rev-c', workspaceRevision: 'ws-stale', coords: [8, 8, 0.9, 0.4], gradeScore: 0.4,
      },
    };

    const aligned = alignKagQuickHopWithManifold4V1(receipt, nodes);
    expect(aligned.schema).toBe('atlas.kag-quick-hop-manifold4-aligned.v1');
    expect(aligned.quickHopChecksum).toBe(receipt.checksum);
    expect(aligned.canonicalAuthority).toBe(false);
    expect(aligned.writesPerformed).toBe(false);
    // 'c' is filtered out because its workspaceRevision ('ws-stale') does not match 'ws-1'
    expect(aligned.manifoldTraversal.candidates.map((cand) => cand.id)).toEqual(['a', 'b']);
    expect(aligned.sourceRefGroups.map((g) => g.filePath)).toEqual(['src/a.ts', 'src/b.ts']);
    expect(aligned.evidenceByTarget.b).toEqual(['edge-1']);
  });
});
