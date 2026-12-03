import { describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { createAtlasGpuSparseCausalCosineClientV1 } from './atlas-gpu-sparse-causal-cosine-client-v1.js';

const shaBytes = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const floatDigest = (values: number[]) => {
  const bytes = Buffer.alloc(values.length * 4);
  values.forEach((value, i) => bytes.writeFloatLE(value, i * 4));
  return shaBytes(bytes);
};
const ordinalDigest = (values: number[]) => {
  const bytes = Buffer.alloc(values.length * 4);
  values.forEach((value, i) => bytes.writeUInt32LE(value, i * 4));
  return shaBytes(bytes);
};

describe('atlas-gpu-sparse-causal-cosine-client-v1', () => {
  it('posts bound eligibility cosine request and verifies non-canonical receipt', async () => {
    const sha = 'a'.repeat(64);
    const workspaceRevision = `sha256:${sha}`;
    const matrixDigest = floatDigest([1, 0, 0, 1]);
    const candidateOrdinalMapChecksum = 'b'.repeat(64);
    const candidateOrdinalSequenceDigest = ordinalDigest([10, 20]);
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        schema: 'atlas.sparse-causal-cosine-rank.v1',
        status: 'NUMERICAL_RANK_PROPOSAL_ONLY',
        executionBackend: 'NUMPY_CPU_ORACLE',
        mode: 'eligibility_masked',
        causalMask: false,
        workspaceRevision,
        representationRevision: 'eg2-test-revision',
        shape: [2, 2],
        dtype: 'float32',
        matrixDigest,
        candidateOrdinalMapChecksum,
        candidateOrdinalSequenceDigest,
        queryNormalization: 'L2_NORMALIZE_V1',
        queryDigest: floatDigest([1, 0]),
        receiptSha256: sha,
        feedforwardApplied: false,
        temperature: 0.5,
        rowCount: 2,
        dimension: 2,
        denseAttentionBytes: 0,
        maskChecksum: sha,
        weightsChecksum: null,
        outputChecksum: sha,
        rows: [
          { rank: 1, candidateOrdinal: 10, rowIndex: 0, cosineScore: 1.0 },
          { rank: 2, candidateOrdinal: 20, rowIndex: 1, cosineScore: 0.42 },
        ],
        canonicalAuthority: false,
        logicalLaneVote: 'NONE',
        writes: { postgres: false, qdrant: false, valkey: false },
      }),
    });

    const client = createAtlasGpuSparseCausalCosineClientV1({
      baseUrl: 'http://127.0.0.1:8098/',
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    const result = await client.rank({
      features: [
        [1, 0],
        [0, 1],
      ],
      query: [1, 0],
      validityMask: [1, 1],
      workspaceRevision,
      representationRevision: 'eg2-test-revision',
      expectedMatrixDigest: matrixDigest,
      candidateOrdinals: [10, 20],
      candidateOrdinalMapChecksum,
      candidateOrdinalSequenceDigest,
      shape: [2, 2],
      dtype: 'float32',
      queryNormalization: 'L2_NORMALIZE_V1',
      temperature: 0.5,
      limit: 2,
    });

    expect(fetchMock).toHaveBeenCalledWith(
      'http://127.0.0.1:8098/v1/sparse-causal-cosine/rank',
      expect.objectContaining({ method: 'POST' }),
    );
    expect(result.canonicalAuthority).toBe(false);
    expect(result.logicalLaneVote).toBe('NONE');
    expect(result.rows[0]?.candidateOrdinal).toBe(10);
  });

  it('rejects unbound requests before calling :8098', async () => {
    const fetchMock = vi.fn();
    const client = createAtlasGpuSparseCausalCosineClientV1({
      baseUrl: 'http://127.0.0.1:8098',
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    await expect(
      client.rank({
        features: [[1, 0]],
        query: [1, 0],
        validityMask: [2 as 0 | 1],
      }),
    ).rejects.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refuses a digest mismatch and GPU request locally', async () => {
    const fetchMock = vi.fn();
    const client = createAtlasGpuSparseCausalCosineClientV1({ fetchImpl: fetchMock as unknown as typeof fetch });
    const input = {
      features: [[1, 0]], query: [1, 0], validityMask: [1 as const],
      workspaceRevision: `sha256:${'a'.repeat(64)}`, representationRevision: 'eg2-test-revision',
      expectedMatrixDigest: '0'.repeat(64), candidateOrdinals: [7],
      candidateOrdinalMapChecksum: 'b'.repeat(64), candidateOrdinalSequenceDigest: ordinalDigest([7]), shape: [1, 2] as [number, number],
      dtype: 'float32' as const, queryNormalization: 'L2_NORMALIZE_V1' as const,
    };
    await expect(client.rank(input)).rejects.toThrow('INPUT_DIGEST_MISMATCH');
    await expect(client.rank({ ...input, expectedMatrixDigest: floatDigest([1, 0]), preferGpu: true })).rejects.toThrow('PROCESS_BOUND_GPU_LEASE_REQUIRED');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
