import { z } from 'zod';
import { createHash } from 'node:crypto';

const digestFloat32 = (values: readonly number[]) => {
  const bytes = Buffer.allocUnsafe(values.length * 4);
  values.forEach((value, index) => bytes.writeFloatLE(value, index * 4));
  return createHash('sha256').update(bytes).digest('hex');
};
const digestOrdinals = (values: readonly number[]) => {
  const bytes = Buffer.allocUnsafe(values.length * 4);
  values.forEach((value, index) => bytes.writeUInt32LE(value, index * 4));
  return createHash('sha256').update(bytes).digest('hex');
};

// JSON numbers are binary64, but the numerical service converts every value to float32.
// Reject values that would overflow to Infinity during that conversion before any request is sent.
const float32Finite = z.number().finite().refine((value) => Number.isFinite(Math.fround(value)), {
  message: 'FLOAT32_VALUE_NOT_REPRESENTABLE',
});

function assertFloat32Representable(values: readonly number[], field: string): void {
  for (let i = 0; i < values.length; i += 1) {
    if (!Number.isFinite(values[i]) || !Number.isFinite(Math.fround(values[i]!))) {
      throw new Error(`${field}_FLOAT32_VALUE_NOT_REPRESENTABLE:${i}`);
    }
  }
}

export const SparseCausalCosineFeedforwardSpecV1Schema = z
  .object({
    w1: z.array(z.array(float32Finite).min(1)).min(1),
    b1: z.array(float32Finite).min(1),
    w2: z.array(z.array(float32Finite).min(1)).min(1),
    b2: z.array(float32Finite).min(1),
    activation: z.enum(['relu', 'gelu']).default('gelu'),
    residual: z.boolean().default(true),
  })
  .strict();

export const SparseCausalCosineRankRequestV1Schema = z
  .object({
    features: z.array(z.array(float32Finite).min(1)).min(1).max(1024),
    query: z.array(float32Finite).min(1).max(4096),
    binaryMask: z.array(z.array(z.union([z.literal(0), z.literal(1)])).min(1)).min(1).max(1024).optional(),
    validityMask: z.array(z.union([z.literal(0), z.literal(1)])).min(1).max(1024).optional(),
    mode: z.enum(['eligibility_masked', 'causal_sequence']).default('eligibility_masked'),
    workspaceRevision: z.string().regex(/^sha256:[0-9a-f]{64}$/),
    representationRevision: z.string().min(1).refine((v) => !['semantic_768:v1', 'representation:unpinned'].includes(v)),
    expectedMatrixDigest: z.string().regex(/^[0-9a-f]{64}$/),
    candidateOrdinals: z.array(z.number().int().nonnegative().max(0xffffffff)).min(1).max(1024),
    candidateOrdinalMapChecksum: z.string().regex(/^[0-9a-f]{64}$/),
    candidateOrdinalSequenceDigest: z.string().regex(/^[0-9a-f]{64}$/),
    shape: z.tuple([z.number().int().positive(), z.number().int().positive()]),
    dtype: z.literal('float32'),
    queryNormalization: z.literal('L2_NORMALIZE_V1'),
    logits: z.array(z.array(z.number().finite())).optional(),
    causalMask: z.boolean().optional(),
    temperature: z.number().finite().positive().default(1.0),
    limit: z.number().int().min(1).max(256).default(10),
    feedforward: SparseCausalCosineFeedforwardSpecV1Schema.optional(),
    preferGpu: z.boolean().default(false),
  })
  .strict()
  .superRefine((value, ctx) => {
    const n = value.features.length;
    const d = value.features[0]?.length ?? 0;
    if (value.shape[0] !== n || value.shape[1] !== d || value.features.some((row) => row.length !== d) || value.query.length !== d || value.candidateOrdinals.length !== n || new Set(value.candidateOrdinals).size !== n) {
      ctx.addIssue({ code: 'custom', message: 'SHAPE_OR_ORDINAL_MISMATCH' });
    }
    if (value.mode === 'eligibility_masked') {
      if (!value.validityMask || value.validityMask.length !== n || value.binaryMask || value.logits || value.feedforward || value.causalMask !== undefined) ctx.addIssue({ code: 'custom', message: 'INVALID_ELIGIBILITY_MODE_FIELDS' });
    } else if (!value.binaryMask || value.binaryMask.length !== n || value.binaryMask.some((row) => row.length !== n) || value.validityMask || value.causalMask === false) {
      ctx.addIssue({ code: 'custom', message: 'INVALID_CAUSAL_MODE_FIELDS' });
    }
    if (value.mode === 'eligibility_masked' && Math.hypot(...value.query.map(Math.fround)) === 0) {
      ctx.addIssue({ code: 'custom', path: ['query'], message: 'ZERO_NORM_QUERY' });
    }
  });

export type SparseCausalCosineRankRequestV1 = z.input<typeof SparseCausalCosineRankRequestV1Schema>;

export type SparseCausalCosineBatchedRankRequestV1 = Omit<
  SparseCausalCosineRankRequestV1,
  'features' | 'candidateOrdinals' | 'candidateOrdinalSequenceDigest' | 'expectedMatrixDigest' | 'shape'
> & {
  features: number[][];
  candidateOrdinals: number[];
  chunkSize?: number;
};

export const SparseCausalCosineRankRowV1Schema = z
  .object({
    rank: z.number().int().min(1),
    candidateOrdinal: z.number().int().nonnegative(),
    rowIndex: z.number().int().nonnegative(),
    cosineScore: z.number().finite(),
  })
  .strict();

export const SparseCausalCosineRankResponseV1Schema = z
  .object({
    schema: z.literal('atlas.sparse-causal-cosine-rank.v1'),
    status: z.literal('NUMERICAL_RANK_PROPOSAL_ONLY'),
    executionBackend: z.enum(['CUPY_SPARSE_CAUSAL_COSINE', 'NUMPY_CPU_ORACLE']),
    mode: z.enum(['eligibility_masked', 'causal_sequence']).optional(),
    causalMask: z.boolean(),
    workspaceRevision: z.string().regex(/^sha256:[0-9a-f]{64}$/),
    representationRevision: z.string().min(1),
    shape: z.tuple([z.number().int().positive(), z.number().int().positive()]),
    dtype: z.literal('float32'),
    matrixDigest: z.string().regex(/^[0-9a-f]{64}$/),
    candidateOrdinalMapChecksum: z.string().regex(/^[0-9a-f]{64}$/),
    candidateOrdinalSequenceDigest: z.string().regex(/^[0-9a-f]{64}$/),
    queryNormalization: z.literal('L2_NORMALIZE_V1'),
    queryDigest: z.string().regex(/^[0-9a-f]{64}$/),
    receiptSha256: z.string().regex(/^[0-9a-f]{64}$/),
    stableTieOrder: z.literal('cosine_desc_then_candidate_ordinal_asc').optional(),
    feedforwardApplied: z.boolean(),
    temperature: z.number().positive(),
    rowCount: z.number().int().positive(),
    dimension: z.number().int().positive(),
    denseAttentionBytes: z.number().int().nonnegative(),
    maskChecksum: z.string().regex(/^[0-9a-f]{64}$/),
    weightsChecksum: z.string().regex(/^[0-9a-f]{64}$/).nullable(),
    outputChecksum: z.string().regex(/^[0-9a-f]{64}$/),
    rows: z.array(SparseCausalCosineRankRowV1Schema),
    canonicalAuthority: z.literal(false),
    logicalLaneVote: z.literal('NONE'),
    writes: z
      .object({
        postgres: z.literal(false),
        qdrant: z.literal(false),
        valkey: z.literal(false),
      })
      .strict(),
  })
  .strict();

export type SparseCausalCosineRankResponseV1 = z.infer<typeof SparseCausalCosineRankResponseV1Schema>;

export const SparseCausalCosineBatchedRankResponseV1Schema = z.object({
  schema: z.literal('atlas.sparse-causal-cosine-batch-merge.v1'),
  status: z.literal('NUMERICAL_RANK_PROPOSAL_ONLY'),
  executionBackend: z.enum(['CUPY_SPARSE_CAUSAL_COSINE', 'NUMPY_CPU_ORACLE']),
  workspaceRevision: z.string().regex(/^sha256:[0-9a-f]{64}$/),
  representationRevision: z.string().min(1),
  candidateOrdinalMapChecksum: z.string().regex(/^[0-9a-f]{64}$/),
  candidateOrdinalSequenceDigest: z.string().regex(/^[0-9a-f]{64}$/),
  matrixDigest: z.string().regex(/^[0-9a-f]{64}$/),
  queryDigest: z.string().regex(/^[0-9a-f]{64}$/),
  shape: z.tuple([z.number().int().positive(), z.number().int().positive()]),
  candidateCount: z.number().int().positive(),
  chunkCount: z.number().int().positive(),
  chunkReceiptSha256: z.array(z.string().regex(/^[0-9a-f]{64}$/)).min(1),
  rows: z.array(SparseCausalCosineRankRowV1Schema),
  canonicalAuthority: z.literal(false),
  logicalLaneVote: z.literal('NONE'),
  limit: z.number().int().min(1).max(256),
  receiptSha256: z.string().regex(/^[0-9a-f]{64}$/),
  writes: z.object({ postgres: z.literal(false), qdrant: z.literal(false), valkey: z.literal(false) }).strict(),
  chunks: z.array(z.object({
    receiptSha256: z.string().regex(/^[0-9a-f]{64}$/),
    matrixDigest: z.string().regex(/^[0-9a-f]{64}$/),
    candidateOrdinalSequenceDigest: z.string().regex(/^[0-9a-f]{64}$/),
    rowCount: z.number().int().positive(),
  }).strict()).min(1),
}).strict();

export type SparseCausalCosineBatchedRankResponseV1 = z.infer<typeof SparseCausalCosineBatchedRankResponseV1Schema>;

export interface SparseCausalCosineClientOptions {
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export function createAtlasGpuSparseCausalCosineClientV1(options: SparseCausalCosineClientOptions = {}) {
  const rawBaseUrl = options.baseUrl ?? process.env.ATLAS_GPU_8098_URL ?? 'http://127.0.0.1:8098';
  const baseUrl = rawBaseUrl.replace(/\/+$/, '');
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 5_000;

  const rankSingle = async (input: SparseCausalCosineRankRequestV1): Promise<SparseCausalCosineRankResponseV1> => {
      const parsed = SparseCausalCosineRankRequestV1Schema.parse(input);
      if (parsed.preferGpu) throw new Error('PROCESS_BOUND_GPU_LEASE_REQUIRED');
      if (digestFloat32(parsed.features.flat()) !== parsed.expectedMatrixDigest || digestOrdinals(parsed.candidateOrdinals) !== parsed.candidateOrdinalSequenceDigest) {
        throw new Error('INPUT_DIGEST_MISMATCH');
      }
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const res = await fetchImpl(`${baseUrl}/v1/sparse-causal-cosine/rank`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(parsed),
          signal: controller.signal,
        });
        if (!res.ok) {
          const text = await res.text().catch(() => '');
          throw new Error(`ATLAS_8098_SPARSE_CAUSAL_COSINE_HTTP_${res.status}:${text}`);
        }
        const json: unknown = await res.json();
        const result = SparseCausalCosineRankResponseV1Schema.parse(json);
        if (result.workspaceRevision !== parsed.workspaceRevision || result.representationRevision !== parsed.representationRevision || result.matrixDigest !== parsed.expectedMatrixDigest || result.candidateOrdinalMapChecksum !== parsed.candidateOrdinalMapChecksum || result.candidateOrdinalSequenceDigest !== parsed.candidateOrdinalSequenceDigest || result.queryDigest !== digestFloat32(parsed.query) || result.mode !== parsed.mode) {
          throw new Error('RESPONSE_IDENTITY_MISMATCH');
        }
        if (result.rowCount !== parsed.features.length || result.dimension !== parsed.query.length || result.shape[0] !== parsed.features.length || result.shape[1] !== parsed.query.length || result.rows.length > parsed.limit) {
          throw new Error('RESPONSE_SHAPE_MISMATCH');
        }
        const seenRows = new Set<number>();
        const seenOrdinals = new Set<number>();
        for (let index = 0; index < result.rows.length; index += 1) {
          const row = result.rows[index]!;
          if (row.rank !== index + 1 || row.rowIndex >= parsed.candidateOrdinals.length || parsed.candidateOrdinals[row.rowIndex] !== row.candidateOrdinal || seenRows.has(row.rowIndex) || seenOrdinals.has(row.candidateOrdinal)) {
            throw new Error('RESPONSE_ORDINAL_MISMATCH');
          }
          const previous = result.rows[index - 1];
          if (previous && (previous.cosineScore < row.cosineScore || (previous.cosineScore === row.cosineScore && previous.candidateOrdinal > row.candidateOrdinal))) {
            throw new Error('RESPONSE_RANK_ORDER_MISMATCH');
          }
          seenRows.add(row.rowIndex);
          seenOrdinals.add(row.candidateOrdinal);
        }
        return result;
      } finally {
        clearTimeout(timer);
      }
    };

  return {
    rank: rankSingle,
    async rankBatched(input: SparseCausalCosineBatchedRankRequestV1) {
      const chunkSize = input.chunkSize ?? 1024;
      if (!Number.isInteger(chunkSize) || chunkSize < 1 || chunkSize > 1024) throw new Error('INVALID_CHUNK_SIZE');
      if (input.mode === 'causal_sequence') throw new Error('CAUSAL_SEQUENCE_CANNOT_BE_CHUNKED');
      if (input.features.length === 0 || input.features.length !== input.candidateOrdinals.length || input.features.some((row) => row.length !== input.query.length)) {
        throw new Error('BATCH_SHAPE_OR_ORDINAL_MISMATCH');
      }
      if (input.features.length > 32_768) throw new Error('BATCH_CANDIDATE_LIMIT_EXCEEDED');
      if (new Set(input.candidateOrdinals).size !== input.candidateOrdinals.length) throw new Error('BATCH_DUPLICATE_CANDIDATE_ORDINAL');
      const fullValidityMask = input.validityMask;
      if (!fullValidityMask || fullValidityMask.length !== input.features.length) throw new Error('BATCH_VALIDITY_MASK_REQUIRED');
      if (input.query.length < 1 || input.query.length > 4096) throw new Error('BATCH_QUERY_DIMENSION_OUT_OF_RANGE');
      assertFloat32Representable(input.query, 'QUERY');
      if (Math.hypot(...input.query.map(Math.fround)) === 0) throw new Error('ZERO_NORM_QUERY');
      input.features.forEach((row, rowIndex) => assertFloat32Representable(row, `FEATURE_ROW_${rowIndex}`));
      if (fullValidityMask.some((value) => value !== 0 && value !== 1)) throw new Error('BATCH_VALIDITY_MASK_MUST_BE_EXACT_0_OR_1');
      const { chunkSize: _chunkSize, ...rankInput } = input;
      const limit = input.limit ?? 10;
      if (!Number.isInteger(limit) || limit < 1 || limit > 256) throw new Error('INVALID_BATCH_TOP_K');

      const chunks: SparseCausalCosineRankResponseV1[] = [];
      for (let start = 0; start < input.features.length; start += chunkSize) {
        const features = input.features.slice(start, start + chunkSize);
        const candidateOrdinals = input.candidateOrdinals.slice(start, start + chunkSize);
        const validityMask = fullValidityMask.slice(start, start + chunkSize);
        chunks.push(await rankSingle({
          ...rankInput,
          features,
          candidateOrdinals,
          validityMask,
          shape: [features.length, input.query.length],
          expectedMatrixDigest: digestFloat32(features.flat()),
          candidateOrdinalSequenceDigest: digestOrdinals(candidateOrdinals),
          limit,
        }));
      }

      const backends = [...new Set(chunks.map((chunk) => chunk.executionBackend))];
      if (backends.length !== 1) throw new Error('BATCH_MIXED_EXECUTION_BACKENDS');
      const sourceIndex = new Map(input.candidateOrdinals.map((ordinal, index) => [ordinal, index]));
      const merged = chunks.flatMap((chunk) => chunk.rows).sort((a, b) =>
        b.cosineScore - a.cosineScore || a.candidateOrdinal - b.candidateOrdinal,
      ).slice(0, limit).map((row, index) => ({
        rank: index + 1,
        candidateOrdinal: row.candidateOrdinal,
        rowIndex: sourceIndex.get(row.candidateOrdinal)!,
        cosineScore: row.cosineScore,
      }));
      if (merged.some((row) => row.rowIndex === undefined)) throw new Error('BATCH_RESULT_ORDINAL_NOT_IN_INPUT');
      const receiptBody = {
        schema: 'atlas.sparse-causal-cosine-batch-merge.v1',
        workspaceRevision: input.workspaceRevision,
        representationRevision: input.representationRevision,
        candidateOrdinalMapChecksum: input.candidateOrdinalMapChecksum,
        candidateOrdinalSequenceDigest: digestOrdinals(input.candidateOrdinals),
        matrixDigest: digestFloat32(input.features.flat()),
        queryDigest: digestFloat32(input.query),
        shape: [input.features.length, input.query.length],
        candidateCount: input.features.length,
        chunkCount: chunks.length,
        chunkReceiptSha256: chunks.map((chunk) => chunk.receiptSha256),
        rows: merged,
        canonicalAuthority: false,
        logicalLaneVote: 'NONE',
      };
      const receiptSha256 = createHash('sha256').update(JSON.stringify(receiptBody)).digest('hex');
      return SparseCausalCosineBatchedRankResponseV1Schema.parse({
        ...receiptBody,
        status: 'NUMERICAL_RANK_PROPOSAL_ONLY' as const,
        executionBackend: backends[0],
        limit,
        receiptSha256,
        writes: { postgres: false as const, qdrant: false as const, valkey: false as const },
        chunks: chunks.map((chunk) => ({
          receiptSha256: chunk.receiptSha256,
          matrixDigest: chunk.matrixDigest,
          candidateOrdinalSequenceDigest: chunk.candidateOrdinalSequenceDigest,
          rowCount: chunk.rowCount,
        })),
      });
    },
  };
}
