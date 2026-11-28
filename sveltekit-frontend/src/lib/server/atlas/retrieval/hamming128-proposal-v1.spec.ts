import { describe, expect, it, vi } from 'vitest';
import { materializeCandidateOrdinalMap } from '../features/canonical-candidate-v1.js';
import { ComputePool } from '$lib/server/workers/compute-pool.js';
import { scoreHamming128ProposalV1 } from './hamming128-proposal-v1.js';

const workspaceRevision = 'sha256:workspace-fixture';
const semanticRevision = 'eg2:artifact-fixture-v1';
const semanticBinding = {
  representationId: 'semantic_768' as const,
  family: 'EMBEDDINGGEMMA_MRL' as const,
  dimensions: 768,
  modelRevision: semanticRevision,
  projectionKind: 'NONE' as const,
  sourceRepresentationId: null,
  projectionRevision: null,
  normalized: true as const,
  available: true,
  availabilityReason: null,
};
const ordinalMap = materializeCandidateOrdinalMap({
  candidateSnapshotRevision: 'snapshot:fixture-v1',
  workspaceRevision,
  producerRevision: 'producer:fixture-v1',
  candidates: [
    { canonicalId: 'chunk:b', packetKey: 'packet:b', sourceRef: 'src/b.ts', treeNodeId: null, symbolVersionId: null, workspaceRevision, sourceRevision: 'sha256:source-b', graphRevision: null, semanticRevision, degradedIdentity: false, evidenceRefs: [], representationBindings: [semanticBinding] },
    { canonicalId: 'chunk:a', packetKey: 'packet:a', sourceRef: 'src/a.ts', treeNodeId: null, symbolVersionId: null, workspaceRevision, sourceRevision: 'sha256:source-a', graphRevision: null, semanticRevision, degradedIdentity: false, evidenceRefs: [], representationBindings: [semanticBinding] },
  ],
});

describe('scoreHamming128ProposalV1', () => {
  it('binds worker scores to the checksum-verified map ordinals', async () => {
    const run = vi.fn(async (_type: string, payload: any) => ({
      schema: 'atlas.hamming128.worker-result.v1',
      authority: 'PROPOSAL_ONLY',
      backend: 'AVX2',
      candidateOrdinals: payload.candidateOrdinals,
      distances: new Uint16Array([1, 4]),
    }));

    const result = await scoreHamming128ProposalV1({
      computePool: { run } as any,
      ordinalMap,
      semanticRevision,
      representationRevision: 'sign-bitset128:fixture-v1',
      querySignature: new Uint8Array(16),
      candidateSignatures: [
        { candidateOrdinal: 1, semanticRevision, signature: new Uint8Array(16).fill(2) },
        { candidateOrdinal: 0, semanticRevision, signature: new Uint8Array(16).fill(1) },
      ],
    });

    expect(run).toHaveBeenCalledWith('hamming128.proposal', expect.objectContaining({
      candidateOrdinals: new Uint32Array([0, 1]),
    }), { timeoutMs: 5000 });
    expect(result.authority).toBe('PROPOSAL_ONLY');
    expect(result.ordinalMapChecksum).toBe(ordinalMap.ordinalMapChecksum);
    expect(result.rows.map((row) => [row.candidateOrdinal, row.canonicalId, row.hammingDistance])).toEqual([
      [0, 'chunk:a', 1],
      [1, 'chunk:b', 4],
    ]);
  });

  it('rejects duplicate and out-of-map candidate ordinals before scheduling', async () => {
    const run = vi.fn();
    const input = {
      computePool: { run } as any,
      ordinalMap,
      semanticRevision,
      representationRevision: 'sign-bitset128:fixture-v1',
      querySignature: new Uint8Array(16),
      candidateSignatures: [
        { candidateOrdinal: 0, semanticRevision, signature: new Uint8Array(16) },
        { candidateOrdinal: 0, semanticRevision, signature: new Uint8Array(16) },
      ],
    };

    await expect(scoreHamming128ProposalV1(input)).rejects.toThrow('HAMMING128_DUPLICATE_CANDIDATE_ORDINAL');
    await expect(scoreHamming128ProposalV1({
      ...input,
      candidateSignatures: [{ candidateOrdinal: 2, semanticRevision, signature: new Uint8Array(16) }],
    })).rejects.toThrow('HAMMING128_ORDINAL_OUTSIDE_MAP');
    expect(run).not.toHaveBeenCalled();
  });

  it('rejects stale ordinal-map checksums before scheduling', async () => {
    const run = vi.fn();
    const corrupted = { ...ordinalMap, ordinalMapChecksum: '0'.repeat(64) };
    await expect(scoreHamming128ProposalV1({
      computePool: { run } as any,
      ordinalMap: corrupted,
      semanticRevision,
      representationRevision: 'sign-bitset128:fixture-v1',
      querySignature: new Uint8Array(16),
      candidateSignatures: [],
    })).rejects.toThrow();
    expect(run).not.toHaveBeenCalled();
  });

  it('runs the bounded proposal task on a real server worker', async () => {
    const computePool = new ComputePool(1, 1, 1024 * 1024);
    try {
      const result = await scoreHamming128ProposalV1({
        computePool,
        ordinalMap,
        semanticRevision,
        representationRevision: 'sign-bitset128:fixture-v1',
        querySignature: new Uint8Array(16),
        candidateSignatures: [
          { candidateOrdinal: 1, semanticRevision, signature: new Uint8Array(16).fill(255) },
          { candidateOrdinal: 0, semanticRevision, signature: new Uint8Array(16).fill(1) },
        ],
      });

      expect(result.authority).toBe('PROPOSAL_ONLY');
      expect(result.backend).toBe('SCALAR');
      expect(result.rows.map((row) => [row.candidateOrdinal, row.hammingDistance])).toEqual([[0, 16], [1, 128]]);
    } finally {
      await computePool.dispose();
    }
  });

  it('filters by bounded radius and returns deterministic distance Top-K', async () => {
    const run = vi.fn(async (_type: string, payload: any) => ({
      schema: 'atlas.hamming128.worker-result.v1', authority: 'PROPOSAL_ONLY', backend: 'SCALAR',
      candidateOrdinals: payload.candidateOrdinals,
      distances: new Uint16Array([7, 2]),
    }));
    const result = await scoreHamming128ProposalV1({
      computePool: { run } as any,
      ordinalMap,
      semanticRevision,
      representationRevision: 'sign-bitset128:fixture-v1',
      querySignature: new Uint8Array(16),
      candidateSignatures: [
        { candidateOrdinal: 1, semanticRevision, signature: new Uint8Array(16) },
        { candidateOrdinal: 0, semanticRevision, signature: new Uint8Array(16) },
      ],
      maxDistance: 4,
      topK: 1,
    });
    expect(result.rows.map((row) => [row.candidateOrdinal, row.hammingDistance])).toEqual([[1, 2]]);
  });

  it('rejects semantic revision mismatches before worker execution', async () => {
    const run = vi.fn();
    await expect(scoreHamming128ProposalV1({
      computePool: { run } as any, ordinalMap, semanticRevision,
      representationRevision: 'sign-bitset128:fixture-v1', querySignature: new Uint8Array(16),
      candidateSignatures: [{ candidateOrdinal: 0, semanticRevision: 'eg1:legacy', signature: new Uint8Array(16) }],
    })).rejects.toThrow();
    expect(run).not.toHaveBeenCalled();
  });
});
