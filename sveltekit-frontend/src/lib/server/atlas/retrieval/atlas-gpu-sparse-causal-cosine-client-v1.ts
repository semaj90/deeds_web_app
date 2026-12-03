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
  });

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
        if (result.rows.some((row) => row.rowIndex >= parsed.candidateOrdinals.length || parsed.candidateOrdinals[row.rowIndex] !== row.candidateOrdinal)) {
          throw new Error('RESPONSE_ORDINAL_MISMATCH');
        }
        return result;
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
