import type { ResidencyTier } from '../policy/ace-residency.js';
import { EXECUTOR_POLICY_V1 } from '../execution/executor-policy-v1.js';

export type SemanticExecutorId = 'qdrant' | 'postgres_exact' | 'cuvs_exact' | 'cagra' | 'turbovec' | 'diskann';
export type GraphExecutorId = 'postgres' | 'neo4j' | 'networkx' | 'cugraph' | 'kag' | 'hypergraph_nary';
export type MathExecutorId = 'pytorch_cpu' | 'pytorch_cuda' | 'cublaslt' | 'cuda_native';
export type NeuralExecutorId = 'cross_encoder_runtime';
export type LexicalSignalId = 'bm25' | 'bm42_experimental' | 'postgres_fts_trigram' | 'legacy_sparse_codec';

export const KERNEL_EXECUTOR_REGISTRY_V1 = {
  policyRuleCount: EXECUTOR_POLICY_V1.length,
  semantic: {
    logicalLane: 'semantic' as const,
    executors: ['qdrant', 'postgres_exact', 'cuvs_exact', 'cagra', 'turbovec', 'diskann'] as const,
    challengers: new Set<SemanticExecutorId>(['cuvs_exact', 'cagra', 'turbovec', 'diskann']),
  },
  graph: {
    logicalLane: 'graph' as const,
    preservesCanonicalProvenance: true as const,
    executors: ['postgres', 'neo4j', 'networkx', 'cugraph', 'kag', 'hypergraph_nary'] as const,
    challengers: new Set<GraphExecutorId>(['cugraph']),
  },
  rerankMath: {
    executors: ['pytorch_cpu', 'pytorch_cuda', 'cublaslt', 'cuda_native'] as const,
    challengers: new Set<MathExecutorId>(['pytorch_cuda', 'cublaslt', 'cuda_native']),
    requiresNumericalParity: true as const,
  },
  neuralCrossEncoder: {
    distinctExecutor: 'cross_encoder_runtime' as NeuralExecutorId,
  },
  lexical: {
    logicalVoteGroup: 'lexical' as const,
    signals: ['bm25', 'bm42_experimental', 'postgres_fts_trigram', 'legacy_sparse_codec'] as const,
  },
} as const;

export interface ExecutorSelectionInput {
  family: 'semantic' | 'graph' | 'rerank_math';
  vramPressure: number;
  residencyTier: ResidencyTier;
  gpuAvailable: boolean;
  admittedExecutors: readonly string[];
  parityVerifiedChallengers: readonly string[];
}

export interface ExecutorSelectionDecision {
  executor: string;
  deviceBackend: 'cpu' | 'gpu' | 'service';
  logicalLane: string;
  fallbackReason: string | null;
}

export function selectKernelExecutor(input: ExecutorSelectionInput): ExecutorSelectionDecision {
  const admitted = new Set(input.admittedExecutors);
  const parity = new Set(input.parityVerifiedChallengers);
  const gpuPermitted = input.gpuAvailable && input.vramPressure <= 0.85 && input.residencyTier !== 'COLD';

  if (input.family === 'semantic') {
    if (gpuPermitted && admitted.has('cagra') && parity.has('cagra')) {
      return { executor: 'cagra', deviceBackend: 'gpu', logicalLane: 'semantic', fallbackReason: null };
    }
    if (gpuPermitted && admitted.has('cuvs_exact') && parity.has('cuvs_exact')) {
      return { executor: 'cuvs_exact', deviceBackend: 'gpu', logicalLane: 'semantic', fallbackReason: null };
    }
    const reason = !gpuPermitted ? 'GPU_PRESSURE_OR_COLD_RESIDENCY' : 'CHALLENGER_NOT_ADMITTED_OR_UNVERIFIED';
    return {
      executor: admitted.has('qdrant') ? 'qdrant' : 'postgres_exact',
      deviceBackend: 'service',
      logicalLane: 'semantic',
      fallbackReason: reason,
    };
  }

  if (input.family === 'graph') {
    if (gpuPermitted && admitted.has('cugraph') && parity.has('cugraph')) {
      return { executor: 'cugraph', deviceBackend: 'gpu', logicalLane: 'graph', fallbackReason: null };
    }
    return {
      executor: admitted.has('neo4j') ? 'neo4j' : 'networkx',
      deviceBackend: admitted.has('neo4j') ? 'service' : 'cpu',
      logicalLane: 'graph',
      fallbackReason: !gpuPermitted ? 'GPU_PRESSURE_OR_COLD_RESIDENCY' : 'CHALLENGER_NOT_ADMITTED_OR_UNVERIFIED',
    };
  }

  // rerank_math
  if (gpuPermitted && admitted.has('cublaslt') && parity.has('cublaslt')) {
    return { executor: 'cublaslt', deviceBackend: 'gpu', logicalLane: 'rerank_math', fallbackReason: null };
  }
  if (gpuPermitted && admitted.has('pytorch_cuda') && parity.has('pytorch_cuda')) {
    return { executor: 'pytorch_cuda', deviceBackend: 'gpu', logicalLane: 'rerank_math', fallbackReason: null };
  }
  return {
    executor: 'pytorch_cpu',
    deviceBackend: 'cpu',
    logicalLane: 'rerank_math',
    fallbackReason: !gpuPermitted ? 'GPU_PRESSURE_OR_COLD_RESIDENCY' : 'CHALLENGER_NOT_ADMITTED_OR_UNVERIFIED',
  };
}

export interface KernelExecutorCallReceiptV1 {
  schema: 'atlas.kernel-executor-call-receipt.v1';
  implementationRevision: string;
  executor: string;
  deviceBackend: 'cpu' | 'gpu' | 'service';
  transport: 'local' | 'grpc' | 'http' | 'ipc';
  latencyMs: number;
  bytesMoved: number;
  cacheStatus: 'HIT' | 'MISS' | 'BYPASS';
  fallbackReason: string | null;
  canonicalAuthority: false;
}

export function buildExecutorCallReceipt(
  input: Omit<KernelExecutorCallReceiptV1, 'schema' | 'canonicalAuthority'>,
): KernelExecutorCallReceiptV1 {
  return {
    schema: 'atlas.kernel-executor-call-receipt.v1',
    ...input,
    canonicalAuthority: false,
  };
}
