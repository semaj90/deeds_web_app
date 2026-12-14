import type { ResidencyTier } from '../policy/ace-residency.js';
import { EXECUTOR_POLICY_V1 } from '../execution/executor-policy-v1.js';

export type SemanticExecutorId = 'qdrant' | 'postgres_exact' | 'cuvs_exact' | 'cagra' | 'turbovec' | 'diskann';
export type GraphExecutorId = 'postgres' | 'neo4j' | 'networkx' | 'cugraph' | 'kag' | 'hypergraph_nary';
export type MathExecutorId = 'pytorch_cpu' | 'pytorch_cuda' | 'libtorch_cuda' | 'cublaslt' | 'cuda_native';
export type EmbeddingExecutorId = 'eg2_cpu_onnx' | 'eg2_trt_rtx';
export type ClusteringExecutorId = 'sklearn_kmeans' | 'sklearn_spectral' | 'som_cpu' | 'cuml_kmeans' | 'cuml_spectral' | 'som_cuda';
export type SupervisedMlExecutorId = 'sklearn_random_forest' | 'xgboost_cpu' | 'cuml_random_forest' | 'xgboost_cuda';
export type DataframeExecutorId = 'polars_cpu' | 'duckdb_sql' | 'polars_gpu_cudf' | 'cudf';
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
    executors: ['pytorch_cpu', 'pytorch_cuda', 'libtorch_cuda', 'cublaslt', 'cuda_native'] as const,
    challengers: new Set<MathExecutorId>(['pytorch_cuda', 'libtorch_cuda', 'cublaslt', 'cuda_native']),
    requiresNumericalParity: true as const,
  },
  embedding: {
    executors: ['eg2_cpu_onnx', 'eg2_trt_rtx'] as const,
    representations: {
      eg2_cpu_onnx: 'semantic_768_eg2_cpu_q8',
      eg2_trt_rtx: 'semantic_768_eg2_trt_rtx_v1',
    } as const,
    allowSilentSubstitution: false as const,
  },
  clustering: {
    executors: ['sklearn_kmeans', 'sklearn_spectral', 'som_cpu', 'cuml_kmeans', 'cuml_spectral', 'som_cuda'] as const,
    challengers: new Set<ClusteringExecutorId>(['cuml_kmeans', 'cuml_spectral', 'som_cuda']),
    requiresSparseGraphAboveVectors: 50_000 as const,
  },
  supervisedMl: {
    executors: ['sklearn_random_forest', 'xgboost_cpu', 'cuml_random_forest', 'xgboost_cuda'] as const,
    challengers: new Set<SupervisedMlExecutorId>(['cuml_random_forest', 'xgboost_cuda']),
    requiresLabeledTargets: true as const,
  },
  dataframe: {
    executors: ['polars_cpu', 'duckdb_sql', 'polars_gpu_cudf', 'cudf'] as const,
    challengers: new Set<DataframeExecutorId>(['polars_gpu_cudf', 'cudf']),
    recordActualEngine: true as const,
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
  family: 'semantic' | 'graph' | 'rerank_math' | 'embedding' | 'clustering' | 'supervised_ml' | 'dataframe';
  vramPressure: number;
  residencyTier: ResidencyTier;
  gpuAvailable: boolean;
  admittedExecutors: readonly string[];
  parityVerifiedChallengers: readonly string[];
  requestedRepresentationId?: string;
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

  if (input.family === 'embedding') {
    if (input.requestedRepresentationId === 'semantic_768_eg2_trt_rtx_v1') {
      if (gpuPermitted && admitted.has('eg2_trt_rtx') && parity.has('eg2_trt_rtx')) {
        return { executor: 'eg2_trt_rtx', deviceBackend: 'gpu', logicalLane: 'embedding', fallbackReason: null };
      }
      throw new Error('REPRESENTATION_MISMATCH_NO_SILENT_SUBSTITUTION:semantic_768_eg2_trt_rtx_v1');
    }
    return {
      executor: 'eg2_cpu_onnx',
      deviceBackend: 'cpu',
      logicalLane: 'embedding',
      fallbackReason: null,
    };
  }

  if (input.family === 'clustering') {
    for (const gpuExec of ['cuml_spectral', 'cuml_kmeans', 'som_cuda'] as const) {
      if (gpuPermitted && admitted.has(gpuExec) && parity.has(gpuExec)) {
        return { executor: gpuExec, deviceBackend: 'gpu', logicalLane: 'clustering', fallbackReason: null };
      }
    }
    const cpuExec = admitted.has('sklearn_spectral') ? 'sklearn_spectral' : (admitted.has('som_cpu') ? 'som_cpu' : 'sklearn_kmeans');
    return {
      executor: cpuExec,
      deviceBackend: 'cpu',
      logicalLane: 'clustering',
      fallbackReason: !gpuPermitted ? 'GPU_PRESSURE_OR_COLD_RESIDENCY' : 'CHALLENGER_NOT_ADMITTED_OR_UNVERIFIED',
    };
  }

  if (input.family === 'supervised_ml') {
    for (const gpuExec of ['cuml_random_forest', 'xgboost_cuda'] as const) {
      if (gpuPermitted && admitted.has(gpuExec) && parity.has(gpuExec)) {
        return { executor: gpuExec, deviceBackend: 'gpu', logicalLane: 'supervised_ml', fallbackReason: null };
      }
    }
    const cpuExec = admitted.has('xgboost_cpu') ? 'xgboost_cpu' : 'sklearn_random_forest';
    return {
      executor: cpuExec,
      deviceBackend: 'cpu',
      logicalLane: 'supervised_ml',
      fallbackReason: !gpuPermitted ? 'GPU_PRESSURE_OR_COLD_RESIDENCY' : 'CHALLENGER_NOT_ADMITTED_OR_UNVERIFIED',
    };
  }

  if (input.family === 'dataframe') {
    for (const gpuExec of ['polars_gpu_cudf', 'cudf'] as const) {
      if (gpuPermitted && admitted.has(gpuExec) && parity.has(gpuExec)) {
        return { executor: gpuExec, deviceBackend: 'gpu', logicalLane: 'dataframe', fallbackReason: null };
      }
    }
    const cpuExec = admitted.has('duckdb_sql') ? 'duckdb_sql' : 'polars_cpu';
    return {
      executor: cpuExec,
      deviceBackend: 'cpu',
      logicalLane: 'dataframe',
      fallbackReason: !gpuPermitted ? 'GPU_PRESSURE_OR_COLD_RESIDENCY' : 'CHALLENGER_NOT_ADMITTED_OR_UNVERIFIED',
    };
  }

  // rerank_math
  if (gpuPermitted && admitted.has('cublaslt') && parity.has('cublaslt')) {
    return { executor: 'cublaslt', deviceBackend: 'gpu', logicalLane: 'rerank_math', fallbackReason: null };
  }
  if (gpuPermitted && admitted.has('libtorch_cuda') && parity.has('libtorch_cuda')) {
    return { executor: 'libtorch_cuda', deviceBackend: 'gpu', logicalLane: 'rerank_math', fallbackReason: null };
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
