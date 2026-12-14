import { z } from 'zod';
import { canonicalSha256V1, sha256HexSchema } from '../prefill/canonical-hash-v1.js';

export const LinkedAlgorithmExecutionManifestV1Schema = z.object({
  schema: z.literal('atlas.linked-algorithm-execution-manifest.v1'),
  skillRevision: z.string().min(1),
  representationId: z.string().min(1),
  representationRevision: z.string().min(1),
  geometryRole: z.string().min(1),
  algorithm: z.string().min(1),
  executor: z.string().min(1),
  device: z.enum(['cpu', 'gpu', 'service']),
  modelOrRouter: z.string().min(1),
  serializationFormat: z.enum(['ARROW_IPC', 'MMAP_F32', 'JSON', 'MSGPACK', 'PROTOBUF', 'RAW_BYTES']),
  transport: z.enum(['local', 'grpc', 'http', 'ipc', 'mcp']),
  cacheStatus: z.enum(['HIT', 'MISS', 'BYPASS']),
  residencyTier: z.enum(['COLD', 'WARM', 'HOT', 'VERY_HOT']),
  exactOrApproximate: z.enum(['EXACT', 'APPROXIMATE']),
  checksumSha256: sha256HexSchema,
}).strict();
export type LinkedAlgorithmExecutionManifestV1 = z.infer<typeof LinkedAlgorithmExecutionManifestV1Schema>;

export const AtlasKernelExecutionReceiptV1Schema = z.object({
  schema: z.literal('atlas.kernel-execution-receipt.v1'),
  requestId: z.string().min(1),
  sessionId: z.string().min(1),
  workflowId: z.string().min(1),
  workflowRevision: z.number().int().nonnegative(),
  inputArtifactChecksums: z.array(sha256HexSchema),
  outputArtifactChecksums: z.array(sha256HexSchema),
  resourceUsage: z.object({
    wallTimeMs: z.number().finite().nonnegative(),
    cpuTimeMs: z.number().finite().nonnegative(),
    peakMemoryBytes: z.number().int().nonnegative(),
    gpuMemoryDeltaBytes: z.number().int().nullable(),
    outputBytes: z.number().int().nonnegative(),
  }).strict(),
  hostCallCount: z.number().int().nonnegative(),
  fallbackReason: z.string().min(1).nullable(),
  warnings: z.array(z.string()),
  exceptionType: z.string().min(1).nullable(),
  producerRevision: z.string().min(1),
  canonicalAuthority: z.literal(false),
  checksumSha256: sha256HexSchema,
}).strict();
export type AtlasKernelExecutionReceiptV1 = z.infer<typeof AtlasKernelExecutionReceiptV1Schema>;

export const AtlasNativeBackendReceiptV1Schema = z.object({
  schema: z.literal('atlas.native-backend-receipt.v1'),
  backendKind: z.enum(['CUBLASLT', 'LIBTORCH', 'CUVS', 'CUTILE', 'CPU_FALLBACK']),
  operation: z.string().min(1),
  backendRevision: z.string().min(1),
  linkedManifestChecksum: sha256HexSchema,
  fallbackReason: z.string().min(1).nullable(),
  canonicalAuthority: z.literal(false),
  checksumSha256: sha256HexSchema,
}).strict();
export type AtlasNativeBackendReceiptV1 = z.infer<typeof AtlasNativeBackendReceiptV1Schema>;

export const JoinedOutcomeReceiptV1Schema = z.object({
  schema: z.literal('atlas.joined-outcome-receipt.v1'),
  linkedKernelReceiptChecksum: sha256HexSchema,
  linkedManifestChecksum: sha256HexSchema,
  validationPassed: z.boolean(),
  materialized: z.boolean(),
  rollbackAvailable: z.boolean(),
  canonicalAuthority: z.literal(false),
  checksumSha256: sha256HexSchema,
}).strict();
export type JoinedOutcomeReceiptV1 = z.infer<typeof JoinedOutcomeReceiptV1Schema>;

export function buildLinkedAlgorithmExecutionManifestV1(
  input: Omit<LinkedAlgorithmExecutionManifestV1, 'schema' | 'checksumSha256'>,
): LinkedAlgorithmExecutionManifestV1 {
  const payload = { schema: 'atlas.linked-algorithm-execution-manifest.v1' as const, ...input };
  return LinkedAlgorithmExecutionManifestV1Schema.parse({ ...payload, checksumSha256: canonicalSha256V1(payload) });
}

export function buildAtlasKernelExecutionReceiptV1(
  input: Omit<AtlasKernelExecutionReceiptV1, 'schema' | 'canonicalAuthority' | 'checksumSha256'>,
): AtlasKernelExecutionReceiptV1 {
  const payload = {
    schema: 'atlas.kernel-execution-receipt.v1' as const,
    ...input,
    inputArtifactChecksums: [...input.inputArtifactChecksums].sort(),
    outputArtifactChecksums: [...input.outputArtifactChecksums].sort(),
    canonicalAuthority: false as const,
  };
  return AtlasKernelExecutionReceiptV1Schema.parse({ ...payload, checksumSha256: canonicalSha256V1(payload) });
}

export function buildAtlasNativeBackendReceiptV1(
  input: Omit<AtlasNativeBackendReceiptV1, 'schema' | 'canonicalAuthority' | 'checksumSha256'>,
): AtlasNativeBackendReceiptV1 {
  const payload = {
    schema: 'atlas.native-backend-receipt.v1' as const,
    ...input,
    canonicalAuthority: false as const,
  };
  return AtlasNativeBackendReceiptV1Schema.parse({ ...payload, checksumSha256: canonicalSha256V1(payload) });
}

export function joinValidationMaterializationToReceipts(input: {
  kernelReceipt: AtlasKernelExecutionReceiptV1;
  manifest: LinkedAlgorithmExecutionManifestV1;
  validationPassed: boolean;
  materialized: boolean;
  rollbackAvailable: boolean;
}): JoinedOutcomeReceiptV1 {
  const payload = {
    schema: 'atlas.joined-outcome-receipt.v1' as const,
    linkedKernelReceiptChecksum: input.kernelReceipt.checksumSha256,
    linkedManifestChecksum: input.manifest.checksumSha256,
    validationPassed: input.validationPassed,
    materialized: input.materialized,
    rollbackAvailable: input.rollbackAvailable,
    canonicalAuthority: false as const,
  };
  return JoinedOutcomeReceiptV1Schema.parse({ ...payload, checksumSha256: canonicalSha256V1(payload) });
}

export function buildMerkleReceiptLineage(receiptChecksums: readonly string[]): {
  leafChecksums: string[];
  merkleRootSha256: string;
  lineageRole: 'INTEGRITY_AND_LINEAGE_ONLY';
} {
  const leaves = [...receiptChecksums].sort();
  if (leaves.length === 0) throw new Error('MERKLE_LINEAGE_EMPTY');
  let level = leaves;
  while (level.length > 1) {
    const next: string[] = [];
    for (let i = 0; i < level.length; i += 2) {
      const left = level[i];
      const right = level[i + 1] ?? left;
      next.push(canonicalSha256V1({ left, right }));
    }
    level = next;
  }
  return {
    leafChecksums: leaves,
    merkleRootSha256: level[0],
    lineageRole: 'INTEGRITY_AND_LINEAGE_ONLY',
  };
}
