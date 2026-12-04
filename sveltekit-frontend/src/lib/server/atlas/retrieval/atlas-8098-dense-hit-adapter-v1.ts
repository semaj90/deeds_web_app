import { createHash } from 'node:crypto';
import { z } from 'zod';

import {
  assertCandidateOrdinalMapIntegrityV1,
  candidateOrdinalMapV1Schema,
  type CandidateOrdinalMapV1,
} from '../features/canonical-candidate-v1.js';
import {
  createAtlasGpuSparseCausalCosineClientV1,
  type SparseCausalCosineBatchedRankRequestV1,
  SparseCausalCosineBatchedRankResponseV1Schema,
  type SparseCausalCosineClientOptions,
  type SparseCausalCosineBatchedRankResponseV1,
} from './atlas-gpu-sparse-causal-cosine-client-v1.js';
import {
  denseSearchNormalizationReceiptV1Schema,
  normalizeDenseExecutorHitsToCandidateOrdinals,
} from './dense-executor-candidate-ordinal-v1.js';
import {
  assertSemanticCandidateSnapshotV1,
  type SemanticCandidateSnapshotV1,
} from './semantic-candidate-snapshot-v1.js';

const sha256Hex = z.string().regex(/^[a-f0-9]{64}$/);

export const Atlas8098DenseHitAdapterInputV1Schema = z.object({
  response: SparseCausalCosineBatchedRankResponseV1Schema,
  ordinalMap: candidateOrdinalMapV1Schema,
  expectedCandidateOrdinals: z.array(z.number().int().nonnegative().max(0xffff_ffff)).min(1),
  expectedMatrixDigest: sha256Hex,
  expectedQueryDigest: sha256Hex,
  expectedRepresentationRevision: z.string().min(1),
  producerRevision: z.string().min(1),
}).strict();

export const Atlas8098DenseHitAdapterReceiptV1Schema = z.object({
  schema: z.literal('atlas.8098-dense-hit-adapter-receipt.v1'),
  status: z.literal('PROPOSAL_ONLY'),
  executionBackend: z.enum(['NUMPY_CPU_ORACLE', 'CUPY_SPARSE_CAUSAL_COSINE']),
  workspaceRevision: z.string().min(1),
  candidateSnapshotRevision: z.string().min(1),
  representationRevision: z.string().min(1),
  candidateOrdinalMapChecksum: sha256Hex,
  matrixDigest: sha256Hex,
  queryDigest: sha256Hex,
  responseReceiptSha256: sha256Hex,
  hits: z.array(z.object({
    schema: z.literal('atlas.dense-search-hit.v1'),
    candidateOrdinal: z.number().int().nonnegative(),
    score: z.number().finite(),
    rank: z.number().int().positive(),
    executor: z.enum(['ATLAS_8098_CPU', 'ATLAS_8098_CUPY']),
    candidateSnapshotRevision: z.string().min(1),
    ordinalMapChecksum: sha256Hex,
    identityAuthority: z.literal(false),
    executorIdentityEscaped: z.literal(false),
  }).strict()),
  normalizationReceipt: denseSearchNormalizationReceiptV1Schema,
  canonicalAuthority: z.literal(false),
  logicalLaneVote: z.literal('NONE'),
  writesPerformed: z.literal(false),
}).strict();

export type Atlas8098DenseHitAdapterReceiptV1 = z.infer<typeof Atlas8098DenseHitAdapterReceiptV1Schema>;

function assertRequestCandidateBindings(input: {
  candidateOrdinals: readonly number[];
  representationRevision: string;
  ordinalMap: CandidateOrdinalMapV1;
}): void {
  for (const ordinal of input.candidateOrdinals) {
    const candidate = input.ordinalMap.candidates[ordinal];
    if (!candidate || candidate.candidateOrdinal !== ordinal) {
      throw new Error(`ATLAS_8098_ORDINAL_NOT_IN_SEALED_MAP:${ordinal}`);
    }
    if (candidate.semanticRevision !== input.representationRevision) {
      throw new Error(`ATLAS_8098_CANDIDATE_REPRESENTATION_MISMATCH:${ordinal}`);
    }
    const binding = candidate.representationBindings.find((item) => item.representationId === 'semantic_768');
    if (!binding?.available || binding.dimensions !== 768) {
      throw new Error(`ATLAS_8098_SEMANTIC_768_BINDING_UNAVAILABLE:${ordinal}`);
    }
  }
}

function digestOrdinals(ordinals: readonly number[]): string {
  const bytes = Buffer.allocUnsafe(ordinals.length * 4);
  ordinals.forEach((ordinal, index) => bytes.writeUInt32LE(ordinal, index * 4));
  return createHash('sha256').update(bytes).digest('hex');
}

function digestFloat32(values: readonly number[]): string {
  const bytes = Buffer.allocUnsafe(values.length * 4);
  values.forEach((value, index) => bytes.writeFloatLE(value, index * 4));
  return createHash('sha256').update(bytes).digest('hex');
}

function batchResponseReceiptDigest(response: SparseCausalCosineBatchedRankResponseV1): string {
  const receiptBody = {
    schema: response.schema,
    workspaceRevision: response.workspaceRevision,
    representationRevision: response.representationRevision,
    candidateOrdinalMapChecksum: response.candidateOrdinalMapChecksum,
    candidateOrdinalSequenceDigest: response.candidateOrdinalSequenceDigest,
    matrixDigest: response.matrixDigest,
    queryDigest: response.queryDigest,
    shape: response.shape,
    candidateCount: response.candidateCount,
    chunkCount: response.chunkCount,
    chunkReceiptSha256: response.chunkReceiptSha256,
    rows: response.rows,
    canonicalAuthority: response.canonicalAuthority,
    logicalLaneVote: response.logicalLaneVote,
  };
  return createHash('sha256').update(JSON.stringify(receiptBody)).digest('hex');
}

/**
 * Resolve 8098's proposal-only scores through the existing sealed candidate map and dense-hit
 * normalizer. The worker's checksum echo is never treated as identity proof by itself.
 */
export function normalizeAtlas8098BatchToDenseHitsV1(input: {
  response: SparseCausalCosineBatchedRankResponseV1 | unknown;
  ordinalMap: CandidateOrdinalMapV1 | unknown;
  expectedCandidateOrdinals: readonly number[];
  expectedMatrixDigest: string;
  expectedQueryDigest: string;
  expectedRepresentationRevision: string;
  producerRevision: string;
}): Atlas8098DenseHitAdapterReceiptV1 {
  const parsed = Atlas8098DenseHitAdapterInputV1Schema.parse({
    ...input,
    expectedCandidateOrdinals: [...input.expectedCandidateOrdinals],
  });
  const { response, ordinalMap } = parsed;
  assertCandidateOrdinalMapIntegrityV1(ordinalMap);

  if (response.status !== 'NUMERICAL_RANK_PROPOSAL_ONLY' || response.canonicalAuthority || response.logicalLaneVote !== 'NONE') {
    throw new Error('ATLAS_8098_RESPONSE_AUTHORITY_CONTRACT_MISMATCH');
  }
  if (response.workspaceRevision !== ordinalMap.workspaceRevision) throw new Error('ATLAS_8098_WORKSPACE_REVISION_MISMATCH');
  if (response.candidateOrdinalMapChecksum !== ordinalMap.ordinalMapChecksum) throw new Error('ATLAS_8098_ORDINAL_MAP_CHECKSUM_MISMATCH');
  if (response.representationRevision !== parsed.expectedRepresentationRevision) throw new Error('ATLAS_8098_REPRESENTATION_REVISION_MISMATCH');
  if (response.matrixDigest !== parsed.expectedMatrixDigest) throw new Error('ATLAS_8098_MATRIX_DIGEST_MISMATCH');
  if (response.queryDigest !== parsed.expectedQueryDigest) throw new Error('ATLAS_8098_QUERY_DIGEST_MISMATCH');
  if (response.candidateOrdinalSequenceDigest !== digestOrdinals(parsed.expectedCandidateOrdinals)) {
    throw new Error('ATLAS_8098_ORDINAL_SEQUENCE_DIGEST_MISMATCH');
  }
  if (response.shape[0] !== parsed.expectedCandidateOrdinals.length || response.shape[1] !== 768 || response.candidateCount !== parsed.expectedCandidateOrdinals.length) {
    throw new Error('ATLAS_8098_POPULATION_SHAPE_MISMATCH');
  }
  if (new Set(parsed.expectedCandidateOrdinals).size !== parsed.expectedCandidateOrdinals.length) {
    throw new Error('ATLAS_8098_DUPLICATE_EXPECTED_ORDINAL');
  }
  if (response.rows.length > response.limit) throw new Error('ATLAS_8098_RESPONSE_EXCEEDS_TOP_K');
  if (response.chunkCount !== response.chunkReceiptSha256.length || response.chunks.length !== response.chunkCount) {
    throw new Error('ATLAS_8098_CHUNK_RECEIPT_COUNT_MISMATCH');
  }
  if (batchResponseReceiptDigest(response) !== response.receiptSha256) {
    throw new Error('ATLAS_8098_BATCH_RECEIPT_CHECKSUM_MISMATCH');
  }

  assertRequestCandidateBindings({
    candidateOrdinals: parsed.expectedCandidateOrdinals,
    representationRevision: response.representationRevision,
    ordinalMap,
  });

  const responseOrdinals = new Set<number>();
  response.rows.forEach((row, index) => {
    if (row.rank !== index + 1 || row.rowIndex >= parsed.expectedCandidateOrdinals.length || parsed.expectedCandidateOrdinals[row.rowIndex] !== row.candidateOrdinal) {
      throw new Error(`ATLAS_8098_RESPONSE_ORDINAL_ORDER_MISMATCH:${row.candidateOrdinal}`);
    }
    const previous = response.rows[index - 1];
    if (previous && (previous.cosineScore < row.cosineScore
      || (previous.cosineScore === row.cosineScore && previous.candidateOrdinal > row.candidateOrdinal))) {
      throw new Error('ATLAS_8098_RESPONSE_RANK_ORDER_MISMATCH');
    }
    if (responseOrdinals.has(row.candidateOrdinal)) throw new Error(`ATLAS_8098_DUPLICATE_RESPONSE_ORDINAL:${row.candidateOrdinal}`);
    responseOrdinals.add(row.candidateOrdinal);
  });

  const executor = response.executionBackend === 'NUMPY_CPU_ORACLE' ? 'ATLAS_8098_CPU' : 'ATLAS_8098_CUPY';
  const normalized = normalizeDenseExecutorHitsToCandidateOrdinals({
    ordinalMap,
    producerRevision: parsed.producerRevision,
    hits: response.rows.map((row) => ({
      executor,
      score: row.cosineScore,
      rank: row.rank,
      candidateOrdinal: row.candidateOrdinal,
      canonicalId: null,
      packetKey: null,
      symbolVersionId: null,
      treeNodeId: null,
      qdrantPointId: null,
      executorLocalId: null,
    })),
  });

  return Atlas8098DenseHitAdapterReceiptV1Schema.parse({
    schema: 'atlas.8098-dense-hit-adapter-receipt.v1',
    status: 'PROPOSAL_ONLY',
    executionBackend: response.executionBackend,
    workspaceRevision: ordinalMap.workspaceRevision,
    candidateSnapshotRevision: ordinalMap.candidateSnapshotRevision,
    representationRevision: response.representationRevision,
    candidateOrdinalMapChecksum: ordinalMap.ordinalMapChecksum,
    matrixDigest: response.matrixDigest,
    queryDigest: response.queryDigest,
    responseReceiptSha256: response.receiptSha256,
    hits: normalized.hits,
    normalizationReceipt: normalized.receipt,
    canonicalAuthority: false,
    logicalLaneVote: 'NONE',
    writesPerformed: false,
  });
}

/**
 * Execute the current 8098 CPU route and resolve its output through the existing sealed-map
 * adapter in one call. This remains proposal-only; it does not add a semantic vote or authority.
 */
export async function rankAtlas8098AndNormalizeDenseHitsV1(input: {
  request: SparseCausalCosineBatchedRankRequestV1;
  ordinalMap: CandidateOrdinalMapV1 | unknown;
  producerRevision: string;
  clientOptions?: SparseCausalCosineClientOptions;
}): Promise<Atlas8098DenseHitAdapterReceiptV1> {
  const ordinalMap = candidateOrdinalMapV1Schema.parse(input.ordinalMap);
  assertCandidateOrdinalMapIntegrityV1(ordinalMap);
  if (input.request.workspaceRevision !== ordinalMap.workspaceRevision) {
    throw new Error('ATLAS_8098_REQUEST_WORKSPACE_REVISION_MISMATCH');
  }
  if (input.request.candidateOrdinalMapChecksum !== ordinalMap.ordinalMapChecksum) {
    throw new Error('ATLAS_8098_REQUEST_ORDINAL_MAP_CHECKSUM_MISMATCH');
  }
  assertRequestCandidateBindings({
    candidateOrdinals: input.request.candidateOrdinals,
    representationRevision: input.request.representationRevision,
    ordinalMap,
  });

  const client = createAtlasGpuSparseCausalCosineClientV1(input.clientOptions);
  const response = await client.rankBatched(input.request);
  return normalizeAtlas8098BatchToDenseHitsV1({
    response,
    ordinalMap,
    expectedCandidateOrdinals: input.request.candidateOrdinals,
    expectedMatrixDigest: digestFloat32(input.request.features.flat()),
    expectedQueryDigest: digestFloat32(input.request.query),
    expectedRepresentationRevision: input.request.representationRevision,
    producerRevision: input.producerRevision,
  });
}

/**
 * Consume the existing identity-bound semantic snapshot instead of accepting a
 * detached matrix. The snapshot owner is deliberately proposal-only: this
 * caller preserves that status and does not claim an independent PG/file
 * readback or canonical authority.
 */
export async function rankSemanticCandidateSnapshotOn8098V1(input: {
  snapshot: SemanticCandidateSnapshotV1;
  ordinalMap: CandidateOrdinalMapV1 | unknown;
  query: readonly number[];
  validityMask?: readonly (0 | 1)[];
  limit: number;
  producerRevision: string;
  clientOptions?: SparseCausalCosineClientOptions;
}): Promise<Atlas8098DenseHitAdapterReceiptV1> {
  const ordinalMap = candidateOrdinalMapV1Schema.parse(input.ordinalMap);
  assertCandidateOrdinalMapIntegrityV1(ordinalMap);
  assertSemanticCandidateSnapshotV1(input.snapshot, ordinalMap);

  if (input.snapshot.representationId !== 'semantic_768' || input.snapshot.dimension !== 768) {
    throw new Error('ATLAS_8098_SEMANTIC_SNAPSHOT_REPRESENTATION_MISMATCH');
  }
  if (input.snapshot.workspaceRevision !== ordinalMap.workspaceRevision
    || input.snapshot.candidateOrdinalMapChecksum !== ordinalMap.ordinalMapChecksum) {
    throw new Error('ATLAS_8098_SEMANTIC_SNAPSHOT_ORDINAL_BINDING_MISMATCH');
  }
  if (input.query.length !== 768 || input.query.some((value) => !Number.isFinite(value) || !Number.isFinite(Math.fround(value)))) {
    throw new Error('ATLAS_8098_QUERY_DIMENSION_OR_VALUE_INVALID');
  }
  if (!Number.isInteger(input.limit) || input.limit < 1 || input.limit > 256) {
    throw new Error('ATLAS_8098_TOP_K_OUT_OF_RANGE');
  }

  const features = input.snapshot.rows.map((row) => row.vector);
  const candidateOrdinals = input.snapshot.rows.map((row) => row.candidateOrdinal);
  const validityMask = input.validityMask ? [...input.validityMask] : features.map(() => 1 as const);
  if (validityMask.length !== features.length || validityMask.some((value) => value !== 0 && value !== 1)) {
    throw new Error('ATLAS_8098_VALIDITY_MASK_MISMATCH');
  }

  return rankAtlas8098AndNormalizeDenseHitsV1({
    request: {
      features,
      query: [...input.query],
      validityMask,
      mode: 'eligibility_masked',
      workspaceRevision: input.snapshot.workspaceRevision,
      representationRevision: input.snapshot.representationRevision,
      candidateOrdinals,
      candidateOrdinalMapChecksum: ordinalMap.ordinalMapChecksum,
      dtype: 'float32',
      queryNormalization: 'L2_NORMALIZE_V1',
      limit: input.limit,
      preferGpu: false,
    },
    ordinalMap,
    producerRevision: input.producerRevision,
    clientOptions: input.clientOptions,
  });
}
