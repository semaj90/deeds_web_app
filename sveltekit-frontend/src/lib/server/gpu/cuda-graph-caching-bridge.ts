/**
 * src/lib/server/gpu/cuda-graph-caching-bridge.ts
 *
 * Reranking entry point with telemetry. CUDA graph capture/replay was removed:
 * the native graph does not compute query similarity.
 */

import { CudaGraphManager } from '../ai/cuda-graph-manager.js';
import { reankWithGPU } from './batch-rerank-orchestrator.js';
import type { ContextHit } from '../ace/retrieval-lanes.js';

export interface CudaGraphCacheStats {
  cacheKey: string;
  cacheHit: boolean;
  captureMs: number | null;
  replayMs: number | null;
  directMs: number | null;
  totalMs: number;
  batchSize: number;
  fastPath: 'capture' | 'replay' | 'direct' | 'skipped';
}

/**
 * Generate a stable cache key for CUDA graph reuse.
 * Format: `rerank:{batchSize}x{dimension}`
 */
function generateCacheKey(batchSize: number, dimension: number = 768): string {
  return `rerank:${batchSize}x${dimension}`;
}

/**
 * Rerank hits with CUDA graph caching.
 *
 * Attempts to use cached CUDA graphs for common batch sizes to avoid
 * repeated graph compilation. Falls back to direct GPU reranking if
 * the cache isn't available or the shape is new.
 *
 * @param queryVector Query embedding (768-dim)
 * @param hits Context hits to rerank
 * @param options Tuning parameters
 * @returns Reranked hits + cache telemetry
 */
export async function reankWithGraphCache(
  queryVector: Float32Array,
  hits: ContextHit[],
  options: { maxCandidates?: number; gpuTimeout?: number; enableGraphCache?: boolean } = {}
): Promise<{ result: Awaited<ReturnType<typeof reankWithGPU>>; telemetry: CudaGraphCacheStats }> {
  const startMs = Date.now();
  const batchSize = Math.min(hits.length, options.maxCandidates ?? 200);
  const dimension = 768;
  const cacheKey = generateCacheKey(batchSize, dimension);
  let telemetry: CudaGraphCacheStats = {
    cacheKey,
    cacheHit: false,
    captureMs: null,
    replayMs: null,
    directMs: null,
    totalMs: 0,
    batchSize,
    fastPath: 'skipped',
  };

  const directStart = Date.now();
  const result = await reankWithGPU(queryVector, hits, options);
  telemetry.directMs = Date.now() - directStart;
  telemetry.fastPath = result.gpuAccelerated ? 'direct' : 'skipped';
  telemetry.totalMs = Date.now() - startMs;

  return { result, telemetry };
}

/** Kept for the startup hook: there are no graphs to pre-capture. */
export async function warmupGraphCache(): Promise<void> {}

/**
 * Log cache telemetry to packet-centric observability (non-blocking).
 */
export async function logGraphCacheTelemetry(telemetry: CudaGraphCacheStats): Promise<void> {
  try {
    const mod = await import('../telemetry/packet-centric-telemetry.js').catch(() => null);
    if (!mod?.recordPacketCentricTelemetry) return;

    await mod.recordPacketCentricTelemetry({
      retrieval_strategy: 'cuda_graph_cache',
      cache_key: telemetry.cacheKey,
      cache_hit: telemetry.cacheHit,
      fast_path: telemetry.fastPath,
      capture_ms: telemetry.captureMs,
      replay_ms: telemetry.replayMs,
      direct_ms: telemetry.directMs,
      total_ms: telemetry.totalMs,
      batch_size: telemetry.batchSize,
      latency_ms: telemetry.totalMs,
    });
  } catch (err) {
    // Non-blocking: telemetry failures don't break retrieval
    console.debug('[CudaGraphCache] Telemetry log failed:', err);
  }
}

/** Graph caching is not used for reranking. */
export function getGraphCacheDiagnostics(): {
  available: boolean;
  warmupComplete: boolean;
  error?: string;
} {
  return { available: false, warmupComplete: false, error: 'CUDA graph replay is not used for reranking' };
}
