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

  it('chunks a bounded population and globally merges by score then candidate ordinal', async () => {
    const workspaceRevision = `sha256:${'a'.repeat(64)}`;
    const candidateOrdinalMapChecksum = 'b'.repeat(64);
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as {
        features: number[][]; query: number[]; candidateOrdinals: number[]; validityMask: number[];
        workspaceRevision: string; representationRevision: string; candidateOrdinalMapChecksum: string;
        candidateOrdinalSequenceDigest: string; expectedMatrixDigest: string; shape: [number, number];
        dtype: 'float32'; queryNormalization: 'L2_NORMALIZE_V1'; mode: 'eligibility_masked'; limit: number; temperature: number;
      };
      const qNorm = Math.hypot(...body.query);
      const ranked = body.features.map((feature, rowIndex) => ({
        rowIndex,
        candidateOrdinal: body.candidateOrdinals[rowIndex]!,
        cosineScore: feature.reduce((sum, value, i) => sum + value * body.query[i]!, 0) / qNorm / Math.hypot(...feature),
      })).sort((a, b) => b.cosineScore - a.cosineScore || a.candidateOrdinal - b.candidateOrdinal).slice(0, body.limit);
      return {
        ok: true,
        json: async () => ({
          schema: 'atlas.sparse-causal-cosine-rank.v1', status: 'NUMERICAL_RANK_PROPOSAL_ONLY',
          executionBackend: 'NUMPY_CPU_ORACLE', mode: body.mode, causalMask: false,
          workspaceRevision: body.workspaceRevision, representationRevision: body.representationRevision,
          shape: body.shape, dtype: body.dtype, matrixDigest: body.expectedMatrixDigest,
          candidateOrdinalMapChecksum: body.candidateOrdinalMapChecksum,
          candidateOrdinalSequenceDigest: body.candidateOrdinalSequenceDigest,
          queryNormalization: body.queryNormalization, queryDigest: floatDigest(body.query),
          receiptSha256: 'c'.repeat(64), stableTieOrder: 'cosine_desc_then_candidate_ordinal_asc',
          feedforwardApplied: false, temperature: body.temperature, rowCount: body.features.length,
          dimension: body.query.length, denseAttentionBytes: 0, maskChecksum: 'd'.repeat(64),
          weightsChecksum: null, outputChecksum: 'e'.repeat(64),
          rows: ranked.map((row, index) => ({ rank: index + 1, ...row })), canonicalAuthority: false,
          logicalLaneVote: 'NONE', writes: { postgres: false, qdrant: false, valkey: false },
        }),
      };
    });
    const client = createAtlasGpuSparseCausalCosineClientV1({ fetchImpl: fetchMock as unknown as typeof fetch });
    const result = await client.rankBatched({
      features: [[1, 0], [1, 0], [0, 1]], query: [1, 0], validityMask: [1, 1, 1],
      workspaceRevision, representationRevision: 'eg2-test-revision', candidateOrdinalMapChecksum,
      candidateOrdinals: [9, 2, 7], chunkSize: 2, limit: 3,
      dtype: 'float32', queryNormalization: 'L2_NORMALIZE_V1',
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result.schema).toBe('atlas.sparse-causal-cosine-batch-merge.v1');
    expect(result.rows.map((row) => row.candidateOrdinal)).toEqual([2, 9, 7]);
    expect(result.rows.map((row) => row.rowIndex)).toEqual([1, 0, 2]);
    expect(result.canonicalAuthority).toBe(false);
    expect(result.writes).toEqual({ postgres: false, qdrant: false, valkey: false });
    expect(result.chunks).toHaveLength(2);
  });

  it('refuses chunked causal sequences and duplicate candidate identities', async () => {
    const fetchMock = vi.fn();
    const client = createAtlasGpuSparseCausalCosineClientV1({ fetchImpl: fetchMock as unknown as typeof fetch });
    const shared = {
      features: [[1, 0], [0, 1]], query: [1, 0], candidateOrdinals: [4, 4],
      workspaceRevision: `sha256:${'a'.repeat(64)}`, representationRevision: 'eg2-test-revision',
      candidateOrdinalMapChecksum: 'b'.repeat(64), dtype: 'float32' as const,
      queryNormalization: 'L2_NORMALIZE_V1' as const, validityMask: [1, 1],
    };
    await expect(client.rankBatched({ ...shared, mode: 'causal_sequence' })).rejects.toThrow('CAUSAL_SEQUENCE_CANNOT_BE_CHUNKED');
    await expect(client.rankBatched(shared)).rejects.toThrow('BATCH_DUPLICATE_CANDIDATE_ORDINAL');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects zero-norm and non-float32 inputs before HTTP execution', async () => {
    const fetchMock = vi.fn();
    const client = createAtlasGpuSparseCausalCosineClientV1({ fetchImpl: fetchMock as unknown as typeof fetch });
    const shared = {
      features: [[1, 0]], query: [1, 0], validityMask: [1 as const],
      workspaceRevision: `sha256:${'a'.repeat(64)}`, representationRevision: 'eg2-test-revision',
      expectedMatrixDigest: floatDigest([1, 0]), candidateOrdinals: [5],
      candidateOrdinalMapChecksum: 'b'.repeat(64), candidateOrdinalSequenceDigest: ordinalDigest([5]),
      shape: [1, 2] as [number, number], dtype: 'float32' as const,
      queryNormalization: 'L2_NORMALIZE_V1' as const,
    };

    await expect(client.rank({ ...shared, query: [0, 0] })).rejects.toThrow('ZERO_NORM_QUERY');
    await expect(client.rank({ ...shared, features: [[1e300, 0]] })).rejects.toThrow('FLOAT32_VALUE_NOT_REPRESENTABLE');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('validates the whole batch before sending any chunk', async () => {
    const fetchMock = vi.fn();
    const client = createAtlasGpuSparseCausalCosineClientV1({ fetchImpl: fetchMock as unknown as typeof fetch });

    await expect(client.rankBatched({
      features: [[1, 0], [1e300, 0]], query: [1, 0], validityMask: [1, 1],
      candidateOrdinals: [5, 6], workspaceRevision: `sha256:${'a'.repeat(64)}`,
      representationRevision: 'eg2-test-revision', candidateOrdinalMapChecksum: 'b'.repeat(64),
      chunkSize: 1, limit: 2, dtype: 'float32', queryNormalization: 'L2_NORMALIZE_V1',
    })).rejects.toThrow('FEATURE_ROW_1_FLOAT32_VALUE_NOT_REPRESENTABLE:0');

    await expect(client.rankBatched({
      features: [[1, 0], [0, 1]], query: [0, 0], validityMask: [1, 1],
      candidateOrdinals: [5, 6], workspaceRevision: `sha256:${'a'.repeat(64)}`,
      representationRevision: 'eg2-test-revision', candidateOrdinalMapChecksum: 'b'.repeat(64),
      chunkSize: 1, limit: 2, dtype: 'float32', queryNormalization: 'L2_NORMALIZE_V1',
    })).rejects.toThrow('ZERO_NORM_QUERY');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects a backend response that violates stable score and ordinal ordering', async () => {
    const workspaceRevision = `sha256:${'a'.repeat(64)}`;
    const mapChecksum = 'b'.repeat(64);
    const ordinals = [9, 2];
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        schema: 'atlas.sparse-causal-cosine-rank.v1', status: 'NUMERICAL_RANK_PROPOSAL_ONLY',
        executionBackend: 'NUMPY_CPU_ORACLE', mode: 'eligibility_masked', causalMask: false,
        workspaceRevision, representationRevision: 'eg2-test-revision', shape: [2, 2], dtype: 'float32',
        matrixDigest: floatDigest([1, 0, 1, 0]), candidateOrdinalMapChecksum: mapChecksum,
        candidateOrdinalSequenceDigest: ordinalDigest(ordinals), queryNormalization: 'L2_NORMALIZE_V1',
        queryDigest: floatDigest([1, 0]), receiptSha256: 'c'.repeat(64),
        stableTieOrder: 'cosine_desc_then_candidate_ordinal_asc', feedforwardApplied: false,
        temperature: 1, rowCount: 2, dimension: 2, denseAttentionBytes: 0,
        maskChecksum: 'd'.repeat(64), weightsChecksum: null, outputChecksum: 'e'.repeat(64),
        // Scores tie, so ordinal 2 must precede ordinal 9.
        rows: [
          { rank: 1, candidateOrdinal: 9, rowIndex: 0, cosineScore: 1 },
          { rank: 2, candidateOrdinal: 2, rowIndex: 1, cosineScore: 1 },
        ],
        canonicalAuthority: false, logicalLaneVote: 'NONE',
        writes: { postgres: false, qdrant: false, valkey: false },
      }),
    });
    const client = createAtlasGpuSparseCausalCosineClientV1({ fetchImpl: fetchMock as unknown as typeof fetch });

    await expect(client.rank({
      features: [[1, 0], [1, 0]], query: [1, 0], validityMask: [1, 1],
      workspaceRevision, representationRevision: 'eg2-test-revision',
      expectedMatrixDigest: floatDigest([1, 0, 1, 0]), candidateOrdinals: ordinals,
      candidateOrdinalMapChecksum: mapChecksum, candidateOrdinalSequenceDigest: ordinalDigest(ordinals),
      shape: [2, 2], dtype: 'float32', queryNormalization: 'L2_NORMALIZE_V1', limit: 2,
    })).rejects.toThrow('RESPONSE_RANK_ORDER_MISMATCH');
  });
});
