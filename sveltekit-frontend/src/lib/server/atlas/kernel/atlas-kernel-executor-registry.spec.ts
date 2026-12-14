import { describe, expect, it } from 'vitest';
import {
  buildExecutorCallReceipt,
  KERNEL_EXECUTOR_REGISTRY_V1,
  selectKernelExecutor,
} from './atlas-kernel-executor-registry.js';

describe('Section 8: Host Executor Registry Behind Skills (8.1–8.6)', () => {
  it('registers semantic, graph, math, distinct CrossEncoder, and unified lexical vote group (8.1–8.4)', () => {
    expect(KERNEL_EXECUTOR_REGISTRY_V1.policyRuleCount).toBeGreaterThan(0);
    expect(KERNEL_EXECUTOR_REGISTRY_V1.semantic.logicalLane).toBe('semantic');
    expect(KERNEL_EXECUTOR_REGISTRY_V1.semantic.executors).toContain('turbovec');
    expect(KERNEL_EXECUTOR_REGISTRY_V1.graph.preservesCanonicalProvenance).toBe(true);
    expect(KERNEL_EXECUTOR_REGISTRY_V1.rerankMath.requiresNumericalParity).toBe(true);
    expect(KERNEL_EXECUTOR_REGISTRY_V1.neuralCrossEncoder.distinctExecutor).toBe('cross_encoder_runtime');
    expect(KERNEL_EXECUTOR_REGISTRY_V1.lexical.logicalVoteGroup).toBe('lexical');
    expect(KERNEL_EXECUTOR_REGISTRY_V1.lexical.signals).toEqual([
      'bm25',
      'bm42_experimental',
      'postgres_fts_trigram',
      'legacy_sparse_codec',
    ]);
  });

  it('selects executors from resource envelope, residency tier, and parity gates rather than skill names (8.5)', () => {
    const gpuSemantic = selectKernelExecutor({
      family: 'semantic',
      vramPressure: 0.3,
      residencyTier: 'HOT',
      gpuAvailable: true,
      admittedExecutors: ['cagra', 'qdrant'],
      parityVerifiedChallengers: ['cagra'],
    });
    expect(gpuSemantic).toEqual({
      executor: 'cagra',
      deviceBackend: 'gpu',
      logicalLane: 'semantic',
      fallbackReason: null,
    });

    const pressureFallback = selectKernelExecutor({
      family: 'semantic',
      vramPressure: 0.92,
      residencyTier: 'HOT',
      gpuAvailable: true,
      admittedExecutors: ['cagra', 'qdrant'],
      parityVerifiedChallengers: ['cagra'],
    });
    expect(pressureFallback).toEqual({
      executor: 'qdrant',
      deviceBackend: 'service',
      logicalLane: 'semantic',
      fallbackReason: 'GPU_PRESSURE_OR_COLD_RESIDENCY',
    });

    const unverifiedMathFallback = selectKernelExecutor({
      family: 'rerank_math',
      vramPressure: 0.2,
      residencyTier: 'HOT',
      gpuAvailable: true,
      admittedExecutors: ['cublaslt', 'pytorch_cpu'],
      parityVerifiedChallengers: [],
    });
    expect(unverifiedMathFallback.executor).toBe('pytorch_cpu');
    expect(unverifiedMathFallback.fallbackReason).toBe('CHALLENGER_NOT_ADMITTED_OR_UNVERIFIED');
  });

  it('emits bounded execution receipts per executor call (8.6)', () => {
    const receipt = buildExecutorCallReceipt({
      implementationRevision: 'sha256:abc123',
      executor: 'qdrant',
      deviceBackend: 'service',
      transport: 'grpc',
      latencyMs: 4.2,
      bytesMoved: 8192,
      cacheStatus: 'BYPASS',
      fallbackReason: 'GPU_PRESSURE_OR_COLD_RESIDENCY',
    });
    expect(receipt.schema).toBe('atlas.kernel-executor-call-receipt.v1');
    expect(receipt.canonicalAuthority).toBe(false);
    expect(receipt.fallbackReason).toBe('GPU_PRESSURE_OR_COLD_RESIDENCY');
  });
});
