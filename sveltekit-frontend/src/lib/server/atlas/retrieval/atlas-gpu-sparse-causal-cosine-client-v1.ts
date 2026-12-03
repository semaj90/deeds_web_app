import { z } from 'zod';

export const SparseCausalCosineFeedforwardSpecV1Schema = z
  .object({
    w1: z.array(z.array(z.number().finite()).min(1)).min(1),
    b1: z.array(z.number().finite()).min(1),
    w2: z.array(z.array(z.number().finite()).min(1)).min(1),
    b2: z.array(z.number().finite()).min(1),
    activation: z.enum(['relu', 'gelu']).default('gelu'),
    residual: z.boolean().default(true),
  })
  .strict();

export const SparseCausalCosineRankRequestV1Schema = z
  .object({
    features: z.array(z.array(z.number().finite()).min(1)).min(1).max(1024),
    query: z.array(z.number().finite()).min(1).max(4096),
    binaryMask: z.array(z.array(z.union([z.literal(0), z.literal(1)])).min(1)).min(1).max(1024),
    mode: z.enum(['eligibility_masked', 'causal_sequence']).default('eligibility_masked'),
    workspaceRevision: z.string().min(1).default('workspace:unpinned'),
    representationRevision: z.string().min(1).default('semantic_768:v1'),
    expectedMatrixDigest: z.string().regex(/^[0-9a-f]{64}$/).optional(),
    candidateOrdinals: z.array(z.number().int().nonnegative()).optional(),
    logits: z.array(z.array(z.number().finite())).optional(),
    causalMask: z.boolean().optional(),
    temperature: z.number().finite().positive().default(1.0),
    limit: z.number().int().min(1).max(256).default(10),
    feedforward: SparseCausalCosineFeedforwardSpecV1Schema.optional(),
    preferGpu: z.boolean().default(true),
  })
  .strict();

export type SparseCausalCosineRankRequestV1 = z.input<typeof SparseCausalCosineRankRequestV1Schema>;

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
    status: z.literal('SPARSE_CAUSAL_COSINE_RANK_PROVEN'),
    executionBackend: z.enum(['CUPY_SPARSE_CAUSAL_COSINE', 'NUMPY_CPU_ORACLE']),
    mode: z.enum(['eligibility_masked', 'causal_sequence']).optional(),
    causalMask: z.boolean(),
    workspaceRevision: z.string().min(1).optional(),
    representationRevision: z.string().min(1).optional(),
    shape: z.tuple([z.number().int().positive(), z.number().int().positive()]).optional(),
    dtype: z.literal('float32').optional(),
    matrixDigest: z.string().regex(/^[0-9a-f]{64}$/).optional(),
    stableTieOrder: z.literal('cosine_desc_then_candidate_ordinal_asc').optional(),
    feedforwardApplied: z.boolean(),
    temperature: z.number().positive(),
    rowCount: z.number().int().positive(),
    dimension: z.number().int().positive(),
    denseAttentionBytes: z.number().int().positive().optional(),
    maskChecksum: z.string().regex(/^[0-9a-f]{64}$/),
    weightsChecksum: z.string().regex(/^[0-9a-f]{64}$/),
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

  return {
    async rank(input: SparseCausalCosineRankRequestV1): Promise<SparseCausalCosineRankResponseV1> {
      const parsed = SparseCausalCosineRankRequestV1Schema.parse(input);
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
        return SparseCausalCosineRankResponseV1Schema.parse(json);
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
