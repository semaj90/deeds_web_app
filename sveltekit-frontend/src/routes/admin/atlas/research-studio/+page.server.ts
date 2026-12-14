import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { PageServerLoad } from './$types';
import { KERNEL_EXECUTOR_REGISTRY_V1 } from '$lib/server/atlas/kernel/atlas-kernel-executor-registry.js';
import { VIRTUAL_KNOWLEDGE_MOUNTS_V1 } from '$lib/server/atlas/kernel/virtual-knowledge-fs-v1.js';

interface ServiceProbeResult {
  id: string;
  label: string;
  port: number;
  url: string;
  status: 'ok' | 'degraded' | 'offline';
  detail: string;
}

async function probeJson(id: string, label: string, port: number, url: string, inspect: (data: any) => { status: 'ok' | 'degraded'; detail: string }): Promise<ServiceProbeResult> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(1500) });
    if (!res.ok) {
      return { id, label, port, url, status: 'degraded', detail: `HTTP ${res.status}` };
    }
    const data = await res.json();
    const evaluated = inspect(data);
    return { id, label, port, url, ...evaluated };
  } catch (err) {
    return {
      id,
      label,
      port,
      url,
      status: 'offline',
      detail: err instanceof Error ? err.message : 'unreachable',
    };
  }
}

export const load: PageServerLoad = async () => {
  const services = await Promise.all([
    probeJson('langgraph', 'LangGraph Orchestrator', 8091, 'http://127.0.0.1:8091/health', (d) => ({
      status: d?.status === 'ok' ? 'ok' : 'degraded',
      detail: `eg2=${d?.eg2_embed ?? 'unknown'} llama=${d?.llama_server ?? 'unknown'}`,
    })),
    probeJson('llama_server', 'llama-server (Ornith / Gemma)', 8090, 'http://127.0.0.1:8090/v1/models', (d) => ({
      status: Array.isArray(d?.data) && d.data.length > 0 ? 'ok' : 'degraded',
      detail: Array.isArray(d?.data) ? d.data.map((m: any) => m?.id).filter(Boolean).join(', ') || 'no models' : 'unknown',
    })),
    probeJson('eg2_cpu', 'EG2 CPU ONNX', 8094, 'http://127.0.0.1:8094/health', (d) => ({
      status: d?.status === 'ok' ? 'ok' : 'degraded',
      detail: String(d?.model_id ?? 'unknown'),
    })),
    probeJson('compute_gpu', 'Atlas GPU Compute', 8098, 'http://127.0.0.1:8098/health', (d) => ({
      status: d?.ok === true ? 'ok' : 'degraded',
      detail: `${d?.device ?? 'no-device'} cuda=${String(d?.cudaAvailable ?? false)}`,
    })),
    probeJson('go_retrieval', 'Go Retrieval', 8100, 'http://127.0.0.1:8100/health', (d) => ({
      status: d?.codebase_search?.ready === true ? 'ok' : 'degraded',
      detail: String(d?.codebase_search?.reason ?? 'ready'),
    })),
    probeJson('neural_decoder', 'Atlas Neural Decoder', 8121, 'http://127.0.0.1:8121/health', (d) => ({
      status: d?.status === 'ok' ? 'ok' : 'degraded',
      detail: `torch=${d?.torchVersion ?? 'unknown'} device=${d?.device ?? 'none'}`,
    })),
  ]);

  const cpus = os.cpus();
  const repoRoot = path.resolve(process.cwd(), '..');
  const parityPath = path.join(repoRoot, 'docs', 'reports', 'native-cabi-parity-receipt-v1.json');
  let nativeParityReceipt: {
    status: string;
    receiptChecksum?: string;
    parityMatrix?: Array<{ case: string; results: Array<{ backend: string; warmMs: number; maxScoreDiffVsCpu: number }> }>;
  } | null = null;
  if (fs.existsSync(parityPath)) {
    try {
      nativeParityReceipt = JSON.parse(fs.readFileSync(parityPath, 'utf-8'));
    } catch {
      nativeParityReceipt = null;
    }
  }
  const parquetPath = path.join(repoRoot, '.tmp', 'review', 'openspec_tasks.parquet');
  const parquetStats = fs.existsSync(parquetPath)
    ? { exists: true, bytes: fs.statSync(parquetPath).size }
    : { exists: false, bytes: 0 };

  return {
    services,
    hardware: {
      cpuModel: cpus[0]?.model ?? 'unknown',
      cpuThreads: cpus.length,
      platform: process.platform,
      arch: process.arch,
      nativeParityReceipt,
      parquetStats,
    },
    capabilityFamilies: [
      { family: 'semantic', executors: [...KERNEL_EXECUTOR_REGISTRY_V1.semantic.executors], note: 'Single fusion vote; Qdrant/cuVS/CAGRA' },
      { family: 'graph', executors: [...KERNEL_EXECUTOR_REGISTRY_V1.graph.executors], note: 'NetworkX CPU oracle; cuGraph/Neo4j derived' },
      { family: 'rerankMath', executors: [...KERNEL_EXECUTOR_REGISTRY_V1.rerankMath.executors], note: 'AtlasNativeCAbiV1 LibTorch / cuBLASLt' },
      { family: 'embedding', executors: [...KERNEL_EXECUTOR_REGISTRY_V1.embedding.executors], note: 'No silent CPU Q8 <-> RTX substitution' },
      { family: 'clustering', executors: [...KERNEL_EXECUTOR_REGISTRY_V1.clustering.executors], note: 'Sparse KNN graph above 50k vectors' },
      { family: 'supervisedMl', executors: [...KERNEL_EXECUTOR_REGISTRY_V1.supervisedMl.executors], note: 'Requires labeled targets; separate from clustering' },
      { family: 'dataframe', executors: [...KERNEL_EXECUTOR_REGISTRY_V1.dataframe.executors], note: 'Polars CPU/GPU + DuckDB SQL' },
    ],
    virtualMounts: VIRTUAL_KNOWLEDGE_MOUNTS_V1,
    deepCircuitStages: [
      'Plan',
      'Documentation & .okf Discovery',
      'Semantic Retrieval (EG2 / Go Retrieval)',
      'Structural Resolution (AST / Symbols)',
      'Graph Expansion (HyperGraphRAG / PPR)',
      'Numerical Analysis (CPU / RTX Parity)',
      'Independent Validation (Receipts / Claims)',
      'ACE Assembly',
      'LLM Synthesis (:8090)',
    ],
  };
};
