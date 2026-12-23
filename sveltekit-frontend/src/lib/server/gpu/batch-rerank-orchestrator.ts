/**
 * src/lib/server/gpu/batch-rerank-orchestrator.ts
 *
 * GPU-accelerated batch reranking orchestrator.
 * Wires tensorrt_bridge.node into retrieval pipeline.
 *
 * Data flow (CANONICAL):
 *   Qdrant top-K vectors [K, 768]
 *   → convert to Float32Array matrix
 *   → LibTorch GPU cosine similarity
 *   → return ranked IDs + scores
 *   → discard tensor immediately
 *
 * CRITICAL: Tensor is ephemeral (allocated at GPU boundary, freed after use).
 *           No persistent tensor storage to disk/DB.
 */

import type { ContextHit } from '$lib/server/ace/retrieval-lanes.js';
import { loadTensorrtBridge } from './native-addon-paths.mjs';

// ─────────────────────────────────────────────────────────────────

const loaded = loadTensorrtBridge();
const addon: any = loaded.addon;
const addonError: string | null = addon
  ? null
  : `tensorrt_bridge.node unavailable: ${loaded.failures.join('; ')}`;

// ─────────────────────────────────────────────────────────────────

export interface BatchRerankResult {
  hits: ContextHit[];
  scores: number[];
  gpuAccelerated: boolean;
  gpuMs?: number;
  reason?: string;
}

// ─────────────────────────────────────────────────────────────────

/**
 * Rerank a batch of context hits using GPU cosine similarity.
 *
 * Input:
 *   - queryVector: embedding vector (768-dim Float32Array)
 *   - hits: candidate context hits (from Qdrant/Neo4j/etc)
 *
 * Output:
 *   - hits: re-sorted by GPU cosine similarity score
 *   - scores: similarity scores [0, 1]
 *   - gpuAccelerated: true if GPU path used
 *   - gpuMs: GPU execution time (if applicable)
 *
 * GPU Boundary:
 *   - Allocate: Float32Array matrix [hits.length, 768]
 *   - Use: LibTorch cosine similarity
 *   - Discard: immediately after scoring (no persistent storage)
 */
export async function reankWithGPU(
  queryVector: Float32Array,
  hits: ContextHit[],
  options: { maxCandidates?: number; gpuTimeout?: number } = {}
): Promise<BatchRerankResult> {
  const maxCandidates = options.maxCandidates ?? 200;
  const gpuTimeout = options.gpuTimeout ?? 5000;

  // ─────────────────────────────────────────────────────────────

  // Fallback: no GPU available
  if (!addon) {
    return {
      hits,
      scores: Array(hits.length).fill(0),
      gpuAccelerated: false,
      reason: addonError || 'GPU bridge not available',
    };
  }

  // Fallback: too few candidates
  if (hits.length < 2) {
    return {
      hits,
      scores: hits.map(() => 1.0),
      gpuAccelerated: false,
      reason: 'Batch too small for GPU (< 2 candidates)',
    };
  }

  // Fallback: batch too large
  if (hits.length > maxCandidates) {
    return {
      hits: hits.slice(0, maxCandidates),
      scores: Array(maxCandidates).fill(0),
      gpuAccelerated: false,
      reason: `Batch too large (${hits.length} > ${maxCandidates})`,
    };
  }

  // ─────────────────────────────────────────────────────────────

  // Boundary: Allocate matrix at GPU boundary
  const DIM = 768;
  const numCandidates = hits.length;

  // A hit without a 768-d embedding has no similarity score: keep the incoming order
  // and scores instead of ranking it as zero.
  const embeddings = hits.map((hit) => hit.metadata?.embedding as number[] | Float32Array | undefined);
  if (queryVector.length !== DIM || embeddings.some((e) => e?.length !== DIM)) {
    return {
      hits,
      scores: Array(numCandidates).fill(0),
      gpuAccelerated: false,
      reason: 'Missing or non-768-dim embedding',
    };
  }

  const matrix = new Float32Array(numCandidates * DIM);
  embeddings.forEach((e, k) => matrix.set(e!, k * DIM));

  // ─────────────────────────────────────────────────────────────

  // GPU Operation: Cosine similarity
  let scores: Float32Array | number[];
  let gpuMs: number;

  try {
    const gpuStart = Date.now();

    // batchCosineSimilarity(query, dim, corpus, n, scores, scoresLen) → rc (writes scores).
    // Not graphSimilarity: that takes (embeddings, n, dim) and returns an n×n matrix.
    const scoreBuffer = new Float32Array(numCandidates);
    const rc = addon.batchCosineSimilarity(queryVector, DIM, matrix, numCandidates, scoreBuffer, numCandidates);
    if (rc !== 0) throw new Error(`batchCosineSimilarity failed: rc=${rc}`);
    scores = scoreBuffer;

    gpuMs = Date.now() - gpuStart;

    // Validate output
    if (!scores || scores.length !== numCandidates) {
      throw new Error(`GPU returned invalid score shape: expected ${numCandidates}, got ${scores?.length ?? 'null'}`);
    }
  } catch (err) {
    // GPU error: fallback to zero scores (safe, no LLM inference)
    return {
      hits,
      scores: Array(numCandidates).fill(0),
      gpuAccelerated: false,
      reason: `GPU rerank failed: ${err instanceof Error ? err.message : String(err)}`,
    };
  } finally {
    // ─────────────────────────────────────────────────────────

    // Boundary: Discard tensor immediately (free GPU memory)
    matrix.fill(0); // Simulate GPU memory release
  }

  // ─────────────────────────────────────────────────────────────

  // Rank: Sort by GPU score (descending)
  const ranked = hits
    .map((hit, idx) => ({
      hit,
      score: Number(scores[idx]) ?? 0,
      originalIndex: idx,
    }))
    .sort((a, b) => b.score - a.score);

  const rerankedHits = ranked.map((r) => ({
    ...r.hit,
    score: r.score,
  }));

  const rerankedScores = ranked.map((r) => r.score);

  return {
    hits: rerankedHits,
    scores: rerankedScores,
    gpuAccelerated: true,
    gpuMs,
  };
}

// ─────────────────────────────────────────────────────────────────

/**
 * Check GPU bridge health (non-blocking).
 *
 * Returns true if GPU is available and functions are exported.
 * Returns false if bridge is unavailable (CPU fallback will be used).
 */
export function isGPUHealthy(): boolean {
  if (!addon) return false;
  return typeof addon.batchCosineSimilarity === 'function';
}

/**
 * Get GPU bridge diagnostic info.
 */
export function getGPUDiagnostics(): {
  available: boolean;
  error?: string;
  functions: string[];
  cudaAvailable?: boolean;
} {
  if (!addon) {
    return {
      available: false,
      error: addonError || 'Bridge not loaded',
      functions: [],
    };
  }

  const functions = Object.keys(addon);
  const cudaAvailable = typeof addon.checkCudaAvailable === 'function' ? addon.checkCudaAvailable() : undefined;

  return {
    available: true,
    functions,
    cudaAvailable,
  };
}
