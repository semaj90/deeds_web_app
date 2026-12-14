import { describe, expect, it } from 'vitest';
import {
  buildAtlasKernelExecutionReceiptV1,
  buildAtlasNativeBackendReceiptV1,
  buildLinkedAlgorithmExecutionManifestV1,
  buildMerkleReceiptLineage,
  JoinedOutcomeReceiptV1Schema,
  joinValidationMaterializationToReceipts,
} from './atlas-kernel-execution-receipts.js';

describe('Section 17: Execution Identity, Native Receipts & Merkle Lineage (17.1–17.5)', () => {
  it('builds linked manifest, kernel execution receipt, native backend receipt, and joined outcome without private CoT (17.1–17.4)', () => {
    const manifest = buildLinkedAlgorithmExecutionManifestV1({
      skillRevision: 'skill-r1',
      representationId: 'semantic_768_eg2_trt_rtx_v1',
      representationRevision: 'rep-r1',
      geometryRole: 'cosine_768d',
      algorithm: 'eg2_exact_topk',
      executor: 'cuvs_exact',
      device: 'gpu',
      modelOrRouter: 'policy-router-v1',
      serializationFormat: 'ARROW_IPC',
      transport: 'ipc',
      cacheStatus: 'BYPASS',
      residencyTier: 'HOT',
      exactOrApproximate: 'EXACT',
    });

    const kernelReceipt = buildAtlasKernelExecutionReceiptV1({
      requestId: 'req-1',
      sessionId: 'ks-1',
      workflowId: 'wf-1',
      workflowRevision: 1,
      inputArtifactChecksums: ['b'.repeat(64), 'a'.repeat(64)],
      outputArtifactChecksums: ['c'.repeat(64)],
      resourceUsage: {
        wallTimeMs: 12.5,
        cpuTimeMs: 4.1,
        peakMemoryBytes: 4096,
        gpuMemoryDeltaBytes: 0,
        outputBytes: 512,
      },
      hostCallCount: 2,
      fallbackReason: null,
      warnings: [],
      exceptionType: null,
      producerRevision: 'test-17-v1',
    });
    expect(kernelReceipt.inputArtifactChecksums).toEqual(['a'.repeat(64), 'b'.repeat(64)]);
    expect(kernelReceipt.canonicalAuthority).toBe(false);

    const nativeReceipt = buildAtlasNativeBackendReceiptV1({
      backendKind: 'CUVS',
      operation: 'batch_cosine_topk',
      backendRevision: 'cuvs-26.08',
      linkedManifestChecksum: manifest.checksumSha256,
      fallbackReason: null,
    });
    expect(nativeReceipt.backendKind).toBe('CUVS');

    const joined = joinValidationMaterializationToReceipts({
      kernelReceipt,
      manifest,
      validationPassed: true,
      materialized: false,
      rollbackAvailable: true,
    });
    expect(joined.linkedKernelReceiptChecksum).toBe(kernelReceipt.checksumSha256);

    expect(() =>
      JoinedOutcomeReceiptV1Schema.parse({
        ...joined,
        privateChainOfThought: 'hidden',
      }),
    ).toThrow();
  });

  it('computes order-independent deterministic Merkle lineage for integrity only (17.5)', () => {
    const h1 = 'a'.repeat(64);
    const h2 = 'b'.repeat(64);
    const h3 = 'c'.repeat(64);

    const m1 = buildMerkleReceiptLineage([h3, h1, h2]);
    const m2 = buildMerkleReceiptLineage([h1, h2, h3]);
    expect(m1.merkleRootSha256).toBe(m2.merkleRootSha256);
    expect(m1.lineageRole).toBe('INTEGRITY_AND_LINEAGE_ONLY');
  });
});
