/**
 * Unified embedding service for Phase 3
 * Consolidates embedding logic from 5 separate endpoints:
 *   - /api/embed
 *   - retrieval/qdrant-search.ts
 *   - retrieval/gpu-knn/+server.ts
 *   - unified-orchestrator.ts
 *   - various client-side embed services
 *
 * Provides:
 * - Model selection (768-dim canonical, derived representations only)
 * - Cache detection (Bifrost L1/L2)
 * - Compatibility fallback chain for explicitly non-canonical callers
 * - Zero-copy tensor handling
 */

import { createHash } from 'node:crypto';
import { assertSemantic768 } from '../embedding/embedding-contract-768.js';
import { executeEmbeddingInputV1 } from '../embedding/embedding-execution-adapter-v1.js';
import { createProviderEmbeddingExecutorV1 } from '../embedding/embedding-provider-executor-v1.js';
import { embedSemantic768Canonical, type Semantic768QueryExecutionEvidence } from '../embedding/canonical-embed.js';

import { ENV } from '../env.server.js';
import { shouldPopulateEmbeddingCacheV1, type QueryExecutionModeV1 } from '../execution/query-execution-policy-v1.js';
/**
 * Embedding result with provenance tracking
 */
export interface EmbeddingResult {
  /** The embedding vector */
  vector: Float32Array;

  /** Model used */
  model: string;

  /** Embedding dimension */
  dimension: number;

  /** Whether result came from cache */
  cached: boolean;

  /** Cache level (L1/L2/none) */
  cache_level?: 'L1' | 'L2';

  /** Execution time in ms */
  exec_ms: number;

  /** Diagnostic execution metadata; representationRevision remains null until independently frozen. */
  semantic768ExecutionEvidence?: Semantic768QueryExecutionEvidence;

  /** Provenance fields returned directly by the :8094 EG2 FastAPI worker. */
  eg2WorkerMetadata?: {
    modelId: string | null;
    artifactManifestSha256: string | null;
    tokenizerSha256: string | null;
    workerSourceSha256: string | null;
    inputSha256: string | null;
    executionProviders: string[];
    truncatedCount: number | null;
    textOnlyExecution: boolean | null;
  };
}

/** Active non-Ollama embedding provider; legacy Ollama remains isolated for EG1/tests only. */
export const DEFAULT_EMBEDDING_PROVIDER = 'eg2' as const;

/**
 * Embedding service configuration
 */
export interface EmbeddingServiceConfig {
  /** Ollama embed model (default: embeddinggemma:latest) */
  embed_model?: string;

  /** Optional explicit model for the 768-dim source lane. */
  embed_model_768?: string;

  /** Deprecated configuration retained only for migration diagnostics. */
  embed_model_384?: string;

  /** Ollama API URL (default: http://127.0.0.1:11434) */
  ollama_url?: string;

  /** Bifrost semantic cache URL (default: http://127.0.0.1:3040/v1) */
  bifrost_url?: string;

  /** Target embedding dimension (default: 768 — canonical native semantic lane) */
  target_dim?: number;

  /** Enable L1 Redis cache */
  enable_l1_cache?: boolean;

  /** Enable L2 Bifrost semantic cache */
  enable_l2_cache?: boolean;

  /** L1 cache TTL in seconds */
  l1_ttl_sec?: number;

  /** Request timeout in ms */
  timeout_ms?: number;
}

const DEFAULT_CONFIG: Required<EmbeddingServiceConfig> = {
  embed_model: process.env.EMBEDDING_MODEL ?? 'google/embeddinggemma-2',
  embed_model_768: process.env.EMBEDDING_MODEL ?? 'google/embeddinggemma-2',
  embed_model_384: process.env.ATLAS_EMBED_MODEL_384 ?? '',
  ollama_url: ENV.OLLAMA_BASE_URL ?? 'http://127.0.0.1:11434',
  bifrost_url: ENV.BIFROST_URL ?? 'http://127.0.0.1:3040/v1',
  // Legacy default remains 768; lane-aware callers should use embedQueryForLane().
  target_dim: 768,
  enable_l1_cache: true,
  enable_l2_cache: true,
  l1_ttl_sec: 3600,
  timeout_ms: 30000,
};

let config = DEFAULT_CONFIG;

/**
 * Initialize embedding service with custom config
 */
export function initEmbeddingService(cfg: Partial<EmbeddingServiceConfig>) {
  config = { ...DEFAULT_CONFIG, ...cfg };
}

/**
 * Get current embedding service config
 */
export function getEmbeddingServiceConfig(): Required<EmbeddingServiceConfig> {
  return { ...config };
}

/**
 * Embed a query string or truncate a pre-computed vector
 *
 * Priority order:
 * 1. L1 Redis exact-match cache (5ms)
 * 2. L2 Bifrost semantic cache (2-5s)
 * 3. Compatibility embedding executor (non-canonical callers only)
 *
 * @param query String query or pre-embedded vector
 * @param target_dim Target dimension (default: config.target_dim)
 * @returns EmbeddingResult with vector, model, caching info
 */
export async function embedQuery(
  query: string | Float32Array | number[],
  target_dim?: number,
  options: { executionMode?: QueryExecutionModeV1 } = {}
): Promise<EmbeddingResult> {
  const start = performance.now();
  const dim = target_dim ?? config.target_dim;

  // Case 1: Pre-computed vector, just truncate if needed
  if (query instanceof Float32Array) {
    const vec = truncateVector(query, dim);
    return {
      vector: vec,
      model: 'pre-embedded',
      dimension: vec.length,
      cached: false,
      exec_ms: performance.now() - start,
    };
  }

  if (Array.isArray(query)) {
    const vec = truncateVector(new Float32Array(query), dim);
    return {
      vector: vec,
      model: 'pre-embedded',
      dimension: vec.length,
      cached: false,
      exec_ms: performance.now() - start,
    };
  }

  // Case 2: String query, try cache then embed
  const queryStr = String(query).trim();
  if (!queryStr) {
    throw new Error('embedQuery: query is empty');
  }

  // Try L1 Redis cache (if available)
  if (config.enable_l1_cache) {
    try {
      const cached = await getL1Cache(queryStr, dim);
      if (cached) {
        return { ...cached, cached: true, cache_level: 'L1', exec_ms: performance.now() - start };
      }
    } catch (err) {
      // Silently fall through if L1 cache unavailable
      console.warn('[EmbeddingService] L1 cache failed, proceeding', err instanceof Error ? err.message : '');
    }
  }

  // Try L2 Bifrost semantic cache (if available)
  if (config.enable_l2_cache) {
    try {
      const cached = await getL2Cache(queryStr, dim);
      if (cached) {
        return { ...cached, cached: true, cache_level: 'L2', exec_ms: performance.now() - start };
      }
    } catch (err) {
      // Silently fall through if L2 cache unavailable
      console.warn('[EmbeddingService] L2 cache failed, proceeding', err instanceof Error ? err.message : '');
    }
  }

  // Case 3: Call Ollama (cold path)
  const result = await embedViaOllama(queryStr, dim);
  const elapsed = performance.now() - start;

  // Store in L1 cache for future requests
  if (config.enable_l1_cache && shouldPopulateEmbeddingCacheV1({ executionMode: options.executionMode })) {
    setL1Cache(queryStr, result.vector, dim).catch((err) => {
      console.warn('[EmbeddingService] Failed to cache result', err instanceof Error ? err.message : '');
    });
  }

  return { ...result, cached: false, exec_ms: elapsed };
}

export type QueryEmbeddingLane = 'dense_384' | 'dense_768' | 'latent_64';

export interface QueryVectorBundle {
  dense384: EmbeddingResult | null;
  dense768: EmbeddingResult | null;
  latent64?: EmbeddingResult | null;
}

export async function embedQueryForLane(
  query: string,
  lane: QueryEmbeddingLane,
  options: { signal?: AbortSignal } = {},
): Promise<EmbeddingResult> {
  const start = performance.now();

  if (lane === 'dense_768') {
    const model = config.embed_model_768 || config.embed_model;
    // requireExact768=true: fail closed if the model returns anything other than
    // 768 raw dims. Without this, truncateVector() below would silently zero-pad
    // a short vector (e.g. a misconfigured 384-dim model on this lane) up to 768,
    // producing a dimensionally-valid but semantically-corrupted embedding that
    // passes every downstream check (Qdrant's own vector-size validation included)
    // while being cosine-scored against real 768-dim embeddings as if legitimate.
    if (ENV.ATLAS_CANONICAL_EMBEDDING_STRICT) {
      return embedViaCanonicalRuntime(query, ENV.EMBEDDING_SERVER_MODEL ?? model, start, options.signal);
    }
    // Keep the chat-only llama-server URL out of this compatibility path. The
    // Ollama-shaped endpoint below is selected only from OLLAMA_BASE_URL; a
    // LLAMA_SERVER_URL-only environment must not turn into
    // `${llamaServer}/api/embeddings`.
    return embedViaOllama(query, 768, model, start, true, options.signal);
  }

  if (lane === 'dense_384') {
    throw new Error('EMBEDDING_LANE_RETIRED:dense_384:use_dense_768_or_official_mrl_lane');
  }

  throw new Error(`Unsupported embedding lane: ${lane}`);
}

async function embedViaCanonicalRuntime(
  query: string,
  model: string,
  startTime: number,
  signal?: AbortSignal,
): Promise<EmbeddingResult> {
  const modelArtifactRevision = ENV.EMBEDDING_MODEL_ARTIFACT_REVISION;
  const tokenizerRevision = ENV.EMBEDDING_TOKENIZER_REVISION;
  const inputPolicyRevision = ENV.EMBEDDING_INPUT_POLICY_REVISION;
  if (!modelArtifactRevision || !tokenizerRevision || !inputPolicyRevision) {
    throw new Error('SEMANTIC_768_STRICT_LINEAGE_CONFIGURATION_REQUIRED');
  }
  const result = await embedSemantic768Canonical(query, {
    model,
    modelArtifactRevision,
    tokenizerRevision,
    inputPolicyRevision,
    // EMB-PROV-01: dedicated strict-lane URL, not the shared EMBEDDING_BASE_URL
    // (see env.server.ts's field comment for why these must stay distinct).
    baseUrl: ENV.EMBEDDING_STRICT_BASE_URL ?? 'http://127.0.0.1:8081',
    signal,
    timeoutMs: config.timeout_ms,
  });
  return {
    vector: Float32Array.from(result.embedding),
    model: result.model,
    dimension: 768,
    cached: false,
    exec_ms: performance.now() - startTime,
    semantic768ExecutionEvidence: {
      representationId: result.representationId,
      representationRevision: result.representationRevision,
      model: result.model,
      executor: result.executor,
      endpoint: result.endpoint,
      modelArtifactRevision: result.modelArtifactRevision,
      tokenizerRevision: result.tokenizerRevision,
      inputPolicyRevision: result.inputPolicyRevision,
      admittedTokenCount: result.admittedTokenCount,
      inputChecksum: result.inputChecksum,
      outputChecksum: result.outputChecksum,
      qualification: result.qualification,
    },
  };
}

/**
 * Truncate or pad embedding to target dimension
 */
function truncateVector(vec: Float32Array, target_dim: number): Float32Array {
  if (vec.length === target_dim) {
    return vec;
  }

  if (vec.length > target_dim) {
    // Truncate to target dimension
    return vec.slice(0, target_dim);
  }

  // Pad with zeros
  const padded = new Float32Array(target_dim);
  padded.set(vec);
  return padded;
}

/**
 * Get embedding from L1 Redis cache
 */
async function getL1Cache(query: string, dim: number): Promise<EmbeddingResult | null> {
  try {
    // Intentionally disabled: AGENTS.md forbids caching raw embeddings/vectors in Redis/Valkey.
    return null;
  } catch {
    return null;
  }
}

/**
 * Set embedding in L1 Redis cache
 */
async function setL1Cache(query: string, vector: Float32Array, dim: number): Promise<void> {
  try {
    // Intentionally disabled: AGENTS.md forbids caching raw embeddings/vectors in Redis/Valkey.
  } catch (err) {
    console.warn('[EmbeddingService] Failed to set L1 cache', err instanceof Error ? err.message : '');
  }
}

/**
 * Get embedding from L2 Bifrost semantic cache
 */
async function getL2Cache(query: string, dim: number): Promise<EmbeddingResult | null> {
  try {
    // Bifrost semantic cache checks similarity, not exact match
    // This is a placeholder for future integration with Bifrost HTTP API
    // const url = `${config.bifrost_url}/cache/semantic?query=${encodeURIComponent(query)}&threshold=0.95`;
    // const res = await fetch(url, { timeout: 5000 });
    // if (res.ok) {
    //   const cached = await res.json();
    //   return { vector: new Float32Array(cached.embedding), ... };
    // }
    return null;
  } catch {
    return null;
  }
}

/**
 * Embed via Ollama (primary path)
 */
async function embedViaOllama(
  query: string,
  dim: number,
  modelOverride = config.embed_model,
  startTime = performance.now(),
  requireExact768 = false,
  signal?: AbortSignal,
): Promise<EmbeddingResult> {
  const url = `${config.ollama_url}/api/embeddings`;
  const requestEmbedding = async (prompt: string): Promise<number[]> => {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: modelOverride, prompt }),
      signal: signal
        ? AbortSignal.any([signal, AbortSignal.timeout(config.timeout_ms)])
        : AbortSignal.timeout(config.timeout_ms),
    });

    if (!res.ok) {
      throw new Error(`Ollama embedding failed: ${res.status}`);
    }

    const json = (await res.json()) as { embedding?: number[] };
    const embedding = json.embedding ?? [];
    if (!Array.isArray(embedding) || embedding.length === 0) {
      throw new Error('Ollama returned empty embedding');
    }
    return embedding;
  };

  const embedding = requireExact768
    ? (await executeEmbeddingInputV1({
        text: query,
        mode: 'unprompted_legacy',
        executor: async (formattedText) => {
          const requestSemantic768Embedding = createProviderEmbeddingExecutorV1({
            provider: {
              provider: 'ollama',
              baseUrl: config.ollama_url,
              modelId: modelOverride,
            },
            timeoutMs: config.timeout_ms,
            signal,
          });
          const rawEmbedding = await requestSemantic768Embedding(formattedText) as number[];
          assertSemantic768(rawEmbedding);
          return rawEmbedding;
        },
      })).embedding
    : await requestEmbedding(query);

  const vec = truncateVector(new Float32Array(embedding), dim);

  return {
    vector: vec,
    model: modelOverride,
    dimension: vec.length,
    cached: false,
    exec_ms: performance.now() - startTime,
  };
}

/**
 * Embed a query via the live EG2 FastAPI worker (`POST ${ENV.EG2_VERIFIED_QUERY_WORKER_ORIGIN}/embed`).
 * Explicit opt-in only: never silently substitutes EG2 vectors for legacy EG1 stored rows
 * (see legacy-embedding-retired-v1.ts). Zero Ollama calls.
 */
export async function embedQueryViaEg2Worker(
  query: string,
  workerUrl: string = ENV.EG2_VERIFIED_QUERY_WORKER_ORIGIN ?? 'http://127.0.0.1:8094',
): Promise<EmbeddingResult> {
  const queryStr = String(query).trim();
  if (!queryStr) {
    throw new Error('embedQueryViaEg2Worker: query is empty');
  }
  const start = performance.now();
  const { EmbeddingGemmaModel } = await import('./embedding-models.js');
  const model = new EmbeddingGemmaModel(workerUrl);
  const { vector: raw, metadata } = await model.embedSingleWithMetadata(queryStr);
  assertSemantic768(raw);
  return {
    vector: Float32Array.from(raw),
    model: metadata.modelId ?? model.name,
    dimension: 768,
    cached: false,
    exec_ms: performance.now() - start,
    eg2WorkerMetadata: metadata,
  };
}

/**
 * Hash query for cache key (SHA-256 hex).
 */
function hashQuery(query: string): string {
  return createHash('sha256').update(query).digest('hex');
}
