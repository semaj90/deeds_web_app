/**
 * Multi-Protocol Embedding Client — server-only.
 *
 * 5-tier fallback chain for batch 768d embeddings:
 *   1. gRPC (50051) — binary protocol, lowest latency
 *   2. QUIC/NATS (4222) — HTTP/3, 0-RTT, multiplexed
 *   3. HTTP/Ollama Batch (/api/embed) — standard REST
 *   4. HTTP/Ollama Sequential (/api/embeddings) — legacy fallback
 *   5. ONNX Local (no network) — network-independent last resort
 *
 * All addresses resolved via ENV.* getters in env.server.ts.
 */
import { assertLegacyEmbeddingEnabled } from '../embedding/legacy-embedding-retired-v1.js';
import { ENV } from '$lib/server/env.server.js';
import { createHash } from 'node:crypto';
import { SERVER_EMBEDDING_MODEL } from '$lib/ai/model-ids.js';
import { embedOrChatFetch } from '$lib/server/ollama.js';
import { buildGrpcClientChannelOptions } from './client-options.js';
import {
  prepareEmbeddingInputV1,
  validateEmbeddingBatchV1,
  type EmbeddingInputModeV1,
  type EmbeddingInputRecipeV1,
} from '$lib/server/embedding/embedding-execution-adapter-v1.js';
import type { QueryExecutionModeV1 } from '$lib/server/execution/query-execution-policy-v1.js';
import { shouldPopulateEmbeddingCacheV1 } from '$lib/server/execution/query-execution-policy-v1.js';
import { CANONICAL_SEMANTIC_ENCODER_REVISION } from '$lib/server/embedding/semantic-lineage.js';
import {
  createSemanticEmbeddingCacheKeyV2,
  hashSemanticEmbeddingCacheKeyV2,
  type SemanticEmbeddingCacheKeyV2,
} from '$lib/server/embedding/semantic-embedding-cache-key-v2.js';
// Proto types inlined (generated/proto archived — regenerate from proto/*.proto if gRPC revived)

// ── Types ──────────────────────────────────────────────────────────────────

export interface ProtoEmbeddingRequest {
  texts: string[];
  model?: string;
  dimensions?: number;
}
export interface ProtoEmbeddingResponse {
  embeddings: number[][];
  model: string;
  dimensions: number;
}
export interface ProtoHealthResponse {
  status: string;
  model: string;
  ready: boolean;
}

export interface EmbeddingOptions {
  httpBatchTimeoutMs?: number;
  httpSingleTimeoutMs?: number;
  preferSequentialHttp?: boolean;
  skipCacheRead?: boolean;
  skipCacheWrite?: boolean;
  taskMode?: EmbeddingInputModeV1;
  title?: string | null;
  executionMode?: QueryExecutionModeV1;
  recordSideEffect?: (entry: {
    subsystem: string; operation: string; reads: number; attemptedWrites: number;
    committedWrites: number; suppressionReason: string | null;
  }) => void;
}

// `onnx-local` remains a legacy receipt/cache label only. This canonical
// generator no longer emits it; ONNX is available through the explicit
// non-canonical challenger API in canonical-embed.ts.
type EmbeddingSource = 'grpc' | 'quic' | 'http-ollama' | 'http-ollama-sequential' | 'http-openai-compatible' | 'onnx-8094' | 'onnx-local' | 'cache';

export type EmbeddingAttemptStatus = 'success' | 'failed' | 'skipped' | 'cache-hit';

export interface EmbeddingAttempt {
  transport: EmbeddingSource;
  status: EmbeddingAttemptStatus;
  detail?: string;
  durationMs?: number;
}

export interface EmbeddingResult {
  vectors: number[][];
  model: string;
  dimension: number;
  source: EmbeddingSource;
  modelArtifactRevision?: string;
  totalMs: number;
  cacheHit?: boolean;
  attempts?: EmbeddingAttempt[];
  inputRecipes?: EmbeddingInputRecipeV1[];
}

export interface EmbeddingTransportHealth {
  status: 'ok' | 'degraded' | 'disabled';
  detail: string;
  stateScope?: 'process';
  observedSinceAt?: string;
  retryAt?: string;
  lastFailureAt?: string;
  lastFailureDetail?: string;
  lastSuccessAt?: string;
}

/**
 * JSONB-compatible embedding cache entry.
 * Stored in Redis as JSON string; shape mirrors what would be indexed in a
 * PostgreSQL JSONB column if the cache were ever promoted to durable storage.
 *
 * Key: `embed:v2:{sha256}` (24h TTL — identity includes producer revisions and prepared input)
 * Qdrant tag enrichment (qdrantTags) is populated fire-and-forget after generation
 * and is used by bifrostChat() to sharpen the semantic cache key.
 */
export interface EmbeddingCacheEntry {
  vector: number[];
  source: EmbeddingSource;
  model: string;
  dimension: number;
  /** Top entity tags from nearest-neighbor Qdrant payload — used in Bifrost cache key */
  qdrantTags: string[];
  queryHash: string; // FNV-1a of original text (8 hex chars)
  createdAt: string; // ISO timestamp
  hitCount: number; // incremented on cache hits (approximate)
  cacheIdentity: SemanticEmbeddingCacheKeyV2;
}

/** Narrow Redis read shape; unqualified legacy values are rejected. */
interface CachedEmbeddingEntry {
  vector: number[];
  source?: EmbeddingSource;
  cacheIdentity: SemanticEmbeddingCacheKeyV2;
}

class EmbeddingGenerationError extends Error {
  attempts: EmbeddingAttempt[];

  constructor(message: string, attempts: EmbeddingAttempt[]) {
    super(message);
    this.name = 'EmbeddingGenerationError';
    this.attempts = attempts;
  }
}

interface EmbeddingCallResult {
  vectors: number[][] | null;
  detail?: string;
}

const HTTP_BATCH_TIMEOUT_MS = ENV.ACE_EMBED_BATCH_TIMEOUT_MS;
const HTTP_SINGLE_TIMEOUT_MS = 45_000; // Standard single-embedding fallback

// ── gRPC client (lazy-loaded, singleton) ───────────────────────────────────

let grpcClient: any = null;
let grpcLoadFailed = false;
let grpcRetryAt = 0; // Timestamp for next retry after failure
let grpcFailLogged = false; // Only log first failure to avoid spam

function getGrpcMethod(client: any, candidates: string[]): ((...args: any[]) => void) | null {
  for (const name of candidates) {
    if (typeof client?.[name] === 'function') {
      return client[name].bind(client);
    }
  }

  return null;
}

async function getGrpcClient(): Promise<any> {
  if (grpcLoadFailed) {
    // Retry after 30s instead of permanent disable
    if (Date.now() < grpcRetryAt) return null;
    grpcLoadFailed = false;
    grpcClient = null;
  }
  if (grpcClient) return grpcClient;

  try {
    const grpc = await import('@grpc/grpc-js');
    const protoLoader = await import('@grpc/proto-loader');
    const { resolve } = await import('path');

    // Use active proto definition (Go microservice archived, but proto still valid)
    const PROTO_PATH = resolve(process.cwd(), '../proto/active/embedding.proto');

    const packageDefinition = await protoLoader.load(PROTO_PATH, {
      keepCase: false,
      longs: Number,
      enums: String,
      defaults: true,
      oneofs: true,
    });

    const protoDescriptor = grpc.loadPackageDefinition(packageDefinition) as any;
    const EmbeddingService = protoDescriptor.embedding.EmbeddingService;

    grpcClient = new EmbeddingService(
      ENV.EMBEDDING_GRPC_URL,
      grpc.credentials.createInsecure(),
      buildGrpcClientChannelOptions({
        maxConnectionIdleMs: 300_000,
        maxConnectionAgeMs: 600_000,
        maxSendMessageLength: 10 * 1024 * 1024,
        maxReceiveMessageLength: 10 * 1024 * 1024,
      })
    );

    return grpcClient;
  } catch (err) {
    if (!grpcFailLogged) {
      console.warn(
        '[embedding-client] gRPC client init failed, will retry silently:',
        (err as Error).message
      );
      grpcFailLogged = true;
    }
    grpcLoadFailed = true;
    grpcRetryAt = Date.now() + 30_000;
    return null;
  }
}

// ── gRPC embedding call ────────────────────────────────────────────────────

async function generateViaGrpc(texts: string[], timeoutMs = 5000): Promise<EmbeddingCallResult> {
  const client = await getGrpcClient();
  if (!client) return { vectors: null, detail: 'client unavailable' };

  return new Promise((resolve) => {
    const deadline = new Date(Date.now() + timeoutMs);

    // Proto: rpc GenerateEmbeddings(EmbeddingRequest) returns (EmbeddingResponse)
    // EmbeddingRequest uses `chunks` field with EmbeddingChunk messages
    const chunks = texts.map((text, i) => ({
      chunkId: `chunk-${i}`,
      text,
      language: 'en',
    }));

    client.generateEmbeddings(
      { chunks, normalize: true, batchSize: texts.length, maxLength: 512 },
      { deadline },
      (err: Error | null, response: any) => {
        if (err) {
          resolve({ vectors: null, detail: err.message });
          return;
        }

        if (!response || response.status === 'error') {
          console.warn('[embedding-client] gRPC response error:', response?.status);
          resolve({ vectors: null, detail: response?.status ?? 'response error' });
          return;
        }

        // Proto: EmbeddingResponse.embeddings[] each has .vector (repeated float)
        const vectors = (response.embeddings ?? []).map((e: any) =>
          Array.isArray(e.vector) ? e.vector : Array.isArray(e.values) ? e.values : []
        );

        resolve({ vectors, detail: 'ok' });
      }
    );
  });
}

// ── QUIC/NATS embedding call ──────────────────────────────────────────────

let natsConnection: any = null;
let natsLoadFailed = false;
let natsRetryAt = 0; // Timestamp for next retry after failure
let natsFailLogged = false; // Only log first failure to avoid spam
let natsLastFailureAt = 0;
let natsLastFailureDetail: string | null = null;
let natsLastSuccessAt = 0;
const quicStateObservedSinceAt = new Date().toISOString();

function markQuicFailure(detail: string, retryDelayMs = 30_000): void {
  natsLoadFailed = true;
  natsRetryAt = Date.now() + retryDelayMs;
  natsLastFailureAt = Date.now();
  natsLastFailureDetail = detail;
}

function markQuicSuccess(): void {
  natsLoadFailed = false;
  natsRetryAt = 0;
  natsLastSuccessAt = Date.now();
}

export function getQuicEmbeddingHealth(): EmbeddingTransportHealth {
  if (!ENV.EMBEDDING_QUIC_ENABLED) {
    return {
      status: 'disabled',
      detail: 'disabled by config',
      stateScope: 'process',
      observedSinceAt: quicStateObservedSinceAt,
    };
  }

  if (natsLoadFailed) {
    return {
      status: 'degraded',
      detail: 'recent connection or request failure',
      stateScope: 'process',
      observedSinceAt: quicStateObservedSinceAt,
      retryAt: natsRetryAt > 0 ? new Date(natsRetryAt).toISOString() : undefined,
      lastFailureAt: natsLastFailureAt > 0 ? new Date(natsLastFailureAt).toISOString() : undefined,
      lastFailureDetail: natsLastFailureDetail ?? undefined,
      lastSuccessAt: natsLastSuccessAt > 0 ? new Date(natsLastSuccessAt).toISOString() : undefined,
    };
  }

  if (natsConnection) {
    return {
      status: 'ok',
      detail: 'connected',
      stateScope: 'process',
      observedSinceAt: quicStateObservedSinceAt,
      lastSuccessAt: natsLastSuccessAt > 0 ? new Date(natsLastSuccessAt).toISOString() : undefined,
      lastFailureAt: natsLastFailureAt > 0 ? new Date(natsLastFailureAt).toISOString() : undefined,
      lastFailureDetail: natsLastFailureDetail ?? undefined,
    };
  }

  return {
    status: 'degraded',
    detail: 'enabled but not yet proven healthy',
    stateScope: 'process',
    observedSinceAt: quicStateObservedSinceAt,
    lastFailureAt: natsLastFailureAt > 0 ? new Date(natsLastFailureAt).toISOString() : undefined,
    lastFailureDetail: natsLastFailureDetail ?? undefined,
    lastSuccessAt: natsLastSuccessAt > 0 ? new Date(natsLastSuccessAt).toISOString() : undefined,
  };
}

async function getNatsConnection(): Promise<any> {
  if (natsLoadFailed) {
    // Retry after 30s instead of permanent disable
    if (Date.now() < natsRetryAt) return null;
    natsLoadFailed = false;
    natsConnection = null;
  }
  if (natsConnection) return natsConnection;

  try {
    const nats = await import('nats');
    natsConnection = await nats.connect({
      servers: [ENV.NATS_URL],
      name: 'embedding-client',
      maxReconnectAttempts: 2,
      reconnectTimeWait: 500,
      timeout: 3000,
    });
    markQuicSuccess();
    return natsConnection;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (!natsFailLogged) {
      console.warn('[embedding-client] NATS/QUIC init failed, will retry silently:', message);
      natsFailLogged = true;
    }
    markQuicFailure(message);
    return null;
  }
}

async function generateViaQuic(texts: string[], timeoutMs = 5000): Promise<EmbeddingCallResult> {
  const nc = await getNatsConnection();
  if (!nc) return { vectors: null, detail: 'connection unavailable' };

  try {
    const codec = {
      encode: (obj: any) => new TextEncoder().encode(JSON.stringify(obj)),
      decode: (data: Uint8Array) => JSON.parse(new TextDecoder().decode(data)),
    };

    const request = {
      texts,
      model: SERVER_EMBEDDING_MODEL,
      normalize: true,
      timestamp: Date.now(),
    };

    const msg = await nc.request('legal.embedding.request', codec.encode(request), {
      timeout: timeoutMs,
    });

    const response = codec.decode(msg.data);
    if (response.status === 'success' && Array.isArray(response.embeddings)) {
      markQuicSuccess();
      return { vectors: response.embeddings, detail: 'ok' };
    }
    const detail = response?.status ?? 'response error';
    markQuicFailure(detail);
    return { vectors: null, detail };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.warn('[embedding-client] QUIC/NATS embedding failed:', message);
    markQuicFailure(message);
    return { vectors: null, detail: message };
  }
}

// ── llama-server embed tier (:8081) ──────────────────────────────────────────
// When the dedicated embedding server is running (npm run embed:start), route
// batch embedding through it before Ollama. Uses OpenAI /v1/embeddings shape.
// Batch size 512 at --ubatch-size 128 gives ~3ms per 512-text batch on GPU.
//
// EMBED-PROVIDER-CONVERGENCE-01: baseUrl comes from resolveEmbeddingProviderV1()
// (embedding-provider-v1.ts), not from reading ENV.OLLAMA_EMBED_BASE_URL
// directly — that direct read was the exact split found live 2026-09-02
// (this tier used OLLAMA_EMBED_BASE_URL while the /api/embed diagnostic route
// reported the live server through EMBEDDING_BASE_URL instead).

async function generateViaLlamaEmbed(
  texts: string[],
): Promise<number[][] | null> {
  const { resolveEmbeddingProviderV1, checkVectorShapeV1 } = await import(
    '$lib/server/embedding/embedding-provider-v1.js'
  );
  const providerV1 = resolveEmbeddingProviderV1();
  if (providerV1.provider !== 'llama_cpp_gguf' || !providerV1.baseUrl) return null;
  const LLAMA_EMBED_URL = providerV1.baseUrl;
  try {
    const res = await fetch(`${LLAMA_EMBED_URL}/v1/embeddings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ input: texts, model: 'embeddinggemma' }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { data?: Array<{ embedding?: number[] }> };
    if (!Array.isArray(data.data) || data.data.length !== texts.length) return null;
    const vectors = data.data.map((d) => d.embedding ?? []);
    // Fail-closed: wrong dimension, non-finite values, or a zero/degenerate
    // norm all disqualify — not just the plain dimension check.
    if (vectors.some((v) => !checkVectorShapeV1(v).ok)) return null;
    return vectors;
  } catch {
    return null;
  }
}

/**
 * EG2 is opt-in for this generic client. The stored corpus behind most callers
 * (`content_embedding_768`) is EG1, and an EG2 query vector is not comparable with it.
 * Without an explicit opt-in the client stays on the EG1 path (Ollama), so the vector
 * space never depends on whether :8094 happens to be up. EG2 query paths should use
 * `embedEg2CodeQueryV1`, which verifies worker identity and applies the task prefix.
 */
export function shouldPreferEg2Onnx8094V1(env: Record<string, string | undefined>): boolean {
  if (env.PREFER_EG2_ONNX_8094 === 'false') return false;
  return Boolean(env.GEMMA2_ONNX_URL?.trim()) || env.PREFER_EG2_ONNX_8094 === 'true';
}

async function generateViaEg2Onnx8094(
  texts: string[],
): Promise<number[][] | null> {
  const explicitUrl = process.env.GEMMA2_ONNX_URL?.trim();
  if (!shouldPreferEg2Onnx8094V1(process.env)) return null;

  const endpoint = (explicitUrl || 'http://127.0.0.1:8094').replace(/\/+$/, '');
  try {
    const { checkVectorShapeV1 } = await import(
      '$lib/server/embedding/embedding-provider-v1.js'
    );
    const res = await fetch(`${endpoint}/embed`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ texts, dims: [768] }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { embeddings?: Record<string, number[][]> };
    const vectors = data.embeddings?.['768'];
    if (!Array.isArray(vectors) || vectors.length !== texts.length) return null;
    if (vectors.some((v) => !checkVectorShapeV1(v).ok)) return null;
    return vectors;
  } catch {
    return null;
  }
}

// ── HTTP/Ollama fallback ───────────────────────────────────────────────────

/**
 * Batch embedding via Ollama /api/embed (input: string[] → embeddings: number[][]).
 * Falls back to sequential /api/embeddings if batch API is unavailable.
 */
async function generateViaHttp(
  texts: string[],
  options: EmbeddingOptions = {}
): Promise<{
  vectors: number[][];
  source: Extract<EmbeddingSource, 'http-ollama' | 'http-ollama-sequential'>;
  attempts: EmbeddingAttempt[];
}> {
  const attempts: EmbeddingAttempt[] = [];

  if (options.preferSequentialHttp) {
    attempts.push({
      transport: 'http-ollama',
      status: 'skipped',
      detail: 'preferSequentialHttp enabled',
    });

    const sequentialStart = performance.now();
    try {
      return {
        vectors: await generateViaHttpSingle(texts, options),
        source: 'http-ollama-sequential',
        attempts: [
          ...attempts,
          {
            transport: 'http-ollama-sequential',
            status: 'success',
            durationMs: Math.round(performance.now() - sequentialStart),
          },
        ],
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new EmbeddingGenerationError(message, [
        ...attempts,
        {
          transport: 'http-ollama-sequential',
          status: 'failed',
          detail: message,
          durationMs: Math.round(performance.now() - sequentialStart),
        },
      ]);
    }
  }

  const batchStart = performance.now();
  try {
    const res = await embedOrChatFetch(`${ENV.OLLAMA_BASE_URL}/api/embed`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: SERVER_EMBEDDING_MODEL, input: texts }),
      signal: AbortSignal.timeout(options.httpBatchTimeoutMs ?? HTTP_BATCH_TIMEOUT_MS),
    });

    if (res.ok) {
      const data = await res.json();
      if (
        data.embeddings &&
        Array.isArray(data.embeddings) &&
        data.embeddings.length === texts.length
      ) {
        return {
          vectors: data.embeddings,
          source: 'http-ollama',
          attempts: [
            {
              transport: 'http-ollama',
              status: 'success',
              durationMs: Math.round(performance.now() - batchStart),
            },
            {
              transport: 'http-ollama-sequential',
              status: 'skipped',
              detail: 'batch embedding succeeded',
            },
          ],
        };
      }

      attempts.push({
        transport: 'http-ollama',
        status: 'failed',
        detail: `unexpected response shape${res.status ? ` (${res.status})` : ''}`,
        durationMs: Math.round(performance.now() - batchStart),
      });
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.warn(
      '[embedding-client] HTTP batch embedding failed, falling back to sequential:',
      message
    );
    attempts.push({
      transport: 'http-ollama',
      status: 'failed',
      detail: message,
      durationMs: Math.round(performance.now() - batchStart),
    });
  }

  const sequentialStart = performance.now();
  try {
    return {
      vectors: await generateViaHttpSingle(texts, options),
      source: 'http-ollama-sequential',
      attempts: [
        ...attempts,
        {
          transport: 'http-ollama-sequential',
          status: 'success',
          durationMs: Math.round(performance.now() - sequentialStart),
        },
      ],
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new EmbeddingGenerationError(message, [
      ...attempts,
      {
        transport: 'http-ollama-sequential',
        status: 'failed',
        detail: message,
        durationMs: Math.round(performance.now() - sequentialStart),
      },
    ]);
  }
}

/** Sequential fallback using /api/embed then legacy /api/embeddings (single prompt per request) */
async function fetchOllamaEmbeddingSingle(
  text: string,
  options: EmbeddingOptions = {}
): Promise<number[]> {
  const urlCandidates = [
    `${ENV.OLLAMA_BASE_URL}/api/embed`,
    `${ENV.OLLAMA_BASE_URL}/api/embeddings`,
  ];
  for (const url of urlCandidates) {
    try {
      const body = url.endsWith('/api/embed')
        ? JSON.stringify({ model: SERVER_EMBEDDING_MODEL, input: text })
        : JSON.stringify({ model: SERVER_EMBEDDING_MODEL, prompt: text });

      const res = await embedOrChatFetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
        signal: AbortSignal.timeout(options.httpSingleTimeoutMs ?? HTTP_SINGLE_TIMEOUT_MS),
      });

      if (!res.ok) continue;

      const data = await res.json();
      const embedding = Array.isArray(data.embedding)
        ? data.embedding
        : Array.isArray((data as any).embeddings?.[0])
          ? (data as any).embeddings[0]
          : null;

      if (Array.isArray(embedding) && embedding.length > 0) {
        return embedding;
      }
    } catch {
      continue;
    }
  }

  throw new Error('Ollama embedding failed for all endpoint variants');
}

async function generateViaHttpSingle(
  texts: string[],
  options: EmbeddingOptions = {}
): Promise<number[][]> {
  const vectors: number[][] = [];

  for (const text of texts) {
    const embedding = await fetchOllamaEmbeddingSingle(text, options);
    vectors.push(embedding);
  }

  return vectors;
}

// ── Public API ─────────────────────────────────────────────────────────────

// ── Redis embedding cache ──────────────────────────────────────────────────

const EMBED_CACHE_TTL = 24 * 60 * 60; // 24h — embeddings are deterministic for same model+text

function createEmbeddingCacheIdentity(text: string, artifactRevision: string): SemanticEmbeddingCacheKeyV2 {
  const inputPolicyRevision = ENV.EMBEDDING_INPUT_POLICY_REVISION;

  return createSemanticEmbeddingCacheKeyV2({
    representationId: 'semantic_768',
    representationRevision: CANONICAL_SEMANTIC_ENCODER_REVISION,
    modelArtifactRevision: artifactRevision,
    tokenizerRevision: `ollama-manifest-bound:${artifactRevision}`,
    inputPolicyRevision,
    normalizedInputChecksum: `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`,
  });
}

async function resolveQualifiedCacheArtifactRevision(): Promise<string | null> {
  if (
    typeof ENV.EMBEDDING_INPUT_POLICY_REVISION !== 'string' || ENV.EMBEDDING_INPUT_POLICY_REVISION.trim() === '' ||
    ENV.EMBEDDING_GRPC_ENABLED || ENV.EMBEDDING_QUIC_ENABLED
  ) return null;

  try {
    const { resolveEmbeddingProviderV1 } = await import('$lib/server/embedding/embedding-provider-v1.js');
    const provider = resolveEmbeddingProviderV1();
    const ollamaBaseUrl = ENV.OLLAMA_BASE_URL?.replace(/\/$/, '');
    if (!ollamaBaseUrl || provider.provider === 'onnx_directml' || provider.baseUrl?.replace(/\/$/, '') !== ollamaBaseUrl) {
      return null;
    }
    const response = await embedOrChatFetch(`${ollamaBaseUrl}/api/tags`);
    if (!response.ok) return null;
    const payload = await response.json() as { models?: Array<{ name?: string; model?: string; digest?: string }> };
    const model = payload.models?.find((candidate) =>
      candidate.name === SERVER_EMBEDDING_MODEL || candidate.model === SERVER_EMBEDDING_MODEL,
    );
    if (!model || typeof model.digest !== 'string') return null;
    const liveRevision = model.digest.startsWith('sha256:') ? model.digest : `sha256:${model.digest}`;
    return /^sha256:[a-f0-9]{64}$/i.test(liveRevision) ? liveRevision : null;
  } catch {
    return null;
  }
}

export async function resolveEmbeddingArtifactRevisionV1(): Promise<string | null> {
  return resolveQualifiedCacheArtifactRevision();
}

function qualifiedEmbeddingCacheRedisKey(identity: SemanticEmbeddingCacheKeyV2): string {
  return `embed:v2:${hashSemanticEmbeddingCacheKeyV2(identity)}`;
}

async function getCachedEmbeddingEntry(
  identity: SemanticEmbeddingCacheKeyV2,
): Promise<CachedEmbeddingEntry | null> {
  try {
    const { getRedis } = await import('../redis.js');
    const redis = getRedis();
    if (!redis) return null;
    const key = qualifiedEmbeddingCacheRedisKey(identity);
    const cached = await Promise.race([
      redis.get(key),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 1000)),
    ]);
    if (!cached) return null;
    const parsed = JSON.parse(cached) as CachedEmbeddingEntry;
    if (!Array.isArray(parsed.vector) || parsed.source === 'onnx-local') return null;
    if (JSON.stringify(parsed.cacheIdentity) !== JSON.stringify(identity)) return null;
    validateEmbeddingBatchV1([parsed.vector], 1);
    return parsed;
  } catch {
    return null;
  }
}

async function setCachedEmbedding(
  text: string,
  vector: number[],
  source: EmbeddingSource,
  cacheIdentity: SemanticEmbeddingCacheKeyV2,
  qdrantTags: string[] = [],
): Promise<void> {
  try {
    if (await resolveQualifiedCacheArtifactRevision() !== cacheIdentity.modelArtifactRevision) return;
    validateEmbeddingBatchV1([vector], 1);
    const { getRedis } = await import('../redis.js');
    const redis = getRedis();
    if (!redis) return;
    const key = qualifiedEmbeddingCacheRedisKey(cacheIdentity);
    const entry: EmbeddingCacheEntry = {
      vector,
      source,
      model:      SERVER_EMBEDDING_MODEL,
      dimension:  vector.length,
      qdrantTags,
      queryHash:  fnv1aHash(text),
      createdAt:  new Date().toISOString(),
      hitCount:   0,
      cacheIdentity,
    };
    await redis.set(key, JSON.stringify(entry), 'EX', EMBED_CACHE_TTL);
  } catch {
    // Cache write failure is non-fatal
  }
}

/** FNV-1a 32-bit (same algorithm used across the codebase for queryHash). */
function fnv1aHash(text: string): string {
  let h = 2166136261;
  for (let i = 0; i < Math.min(text.length, 512); i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

/**
 * Enrich an embedding vector with entity tags from the nearest-neighbor
 * Qdrant payload. Fire-and-forget — never throws. Returns top-8 tags.
 *
 * Uses the `research_summaries` conceptual space; searches whichever
 * collections are available (legal_documents, legal_canon_chunks).
 */
export async function enrichEmbeddingWithQdrantTags(
  vector: number[],
  pipeline: string = 'ace',
): Promise<string[]> {
  try {
    const { qdrant } = await import('../vector/qdrant-manager.js');
    // Search the canon plus contextual legal documents for entity_tags in payload
    const collections = ['legal_documents', 'legal_canon_chunks'];
    const tagSets = await Promise.all(
      collections.map((col) =>
        qdrant
          .hybridSearch({
            query: '',
            queryEmbedding: vector,
            collection: col,
            limit: 3,
            scoreThreshold: 0.65,
          })
          .then((res: { results: { payload?: Record<string, unknown> }[] }) =>
            res.results.flatMap((r) => (r.payload?.entity_tags as string[] | undefined) ?? [])
          )
          .catch(() => [] as string[])
      )
    );
    const allTags = [...new Set(tagSets.flat())];
    // Also pull from web:research:idx for the pipeline — these have fresh tags
    if (allTags.length < 4) {
      const { getRedis } = await import('../redis.js');
      const redis = getRedis();
      const hashes = await redis
        .zrevrange(`web:research:idx:${pipeline}`, 0, 2)
        .catch(() => [] as string[]);
      for (const h of hashes) {
        const raw = await redis.get(`web:research:sum:${h}`).catch(() => null);
        if (!raw) continue;
        try {
          const s = JSON.parse(raw) as { entityTags?: string[] };
          allTags.push(...(s.entityTags ?? []));
        } catch {
          /* */
        }
      }
    }
    return [...new Set(allTags)].slice(0, 8);
  } catch {
    return [];
  }
}

/**
 * Generate embeddings and immediately persist a rich JSONB cache entry.
 * Returned EmbeddingCacheEntry.qdrantTags can be passed to bifrostChat()
 * as `entityTags` to sharpen the Bifrost semantic cache key.
 */
export async function generateEmbeddingsWithTags(
  texts: string[],
  pipeline: string = 'ace',
  options: EmbeddingOptions = {},
): Promise<{ result: EmbeddingResult; qdrantTags: string[] }> {
  const result = await generateEmbeddings(texts, options);
  // Enrich the first text's embedding with Qdrant tags (fire-and-forget for rest)
  const qdrantTags = result.vectors[0]?.length
    ? await enrichEmbeddingWithQdrantTags(result.vectors[0], pipeline)
    : [];
  // Back-fill tags into cache entries for all texts (non-blocking)
  const lookupOnly = !shouldPopulateEmbeddingCacheV1(options);
  if (qdrantTags.length && lookupOnly) options.recordSideEffect?.({
    subsystem: 'embedding-cache', operation: 'populate-tags-on-miss', reads: 0,
    attemptedWrites: texts.length, committedWrites: 0,
    suppressionReason: 'READ_ONLY_CACHE_LOOKUP_ONLY',
  });
  if (qdrantTags.length && !lookupOnly) {
    const artifactRevision = await resolveQualifiedCacheArtifactRevision();
    for (let i = 0; i < texts.length; i++) {
      const cacheText = prepareEmbeddingInputV1({ text: texts[i], mode: options.taskMode, title: options.title }).formattedText;
      if (!artifactRevision) continue;
      const cacheIdentity = createEmbeddingCacheIdentity(cacheText, artifactRevision);
      setCachedEmbedding(cacheText, result.vectors[i], result.source, cacheIdentity, qdrantTags).catch(() => {});
    }
  }
  return { result, qdrantTags };
}

/**
 * Generate embeddings for a batch of texts.
 * Checks Redis cache first, then falls back through 5-tier chain.
 * 5-tier fallback: gRPC → QUIC/NATS → HTTP batch → HTTP sequential → ONNX local (no network).
 *
 * Dimension contract: 768-dim (embeddinggemma, L2-normalized).
 * Canonical generation uses the configured server/provider chain. Local ONNX
 * results remain challenger-only until their representation parity is proven.
 */
export async function generateEmbeddings(
  texts: string[],
  options: EmbeddingOptions = {}
): Promise<EmbeddingResult> {
  assertLegacyEmbeddingEnabled('generateEmbeddings');
  const lookupOnly = !shouldPopulateEmbeddingCacheV1(options);
  const start = performance.now();
  const attempts: EmbeddingAttempt[] = [];
  const preparedInputs = texts.map((text) => prepareEmbeddingInputV1({
    text,
    mode: options.taskMode,
    title: options.title,
  }));
  const cacheTexts = preparedInputs.map((prepared) => prepared.formattedText);

  const cacheArtifactRevision = await resolveQualifiedCacheArtifactRevision();
  const cacheIdentities = cacheArtifactRevision
    ? cacheTexts.map((text) => createEmbeddingCacheIdentity(text, cacheArtifactRevision))
    : texts.map(() => null);
  const cacheIdentityQualified = cacheIdentities.every((identity) => identity !== null);
  const cachedEntries = options.skipCacheRead || !cacheIdentityQualified
    ? texts.map(() => null)
    : await Promise.all(cacheIdentities.map((identity) =>
        identity ? getCachedEmbeddingEntry(identity) : Promise.resolve(null),
      ));
  options.recordSideEffect?.({
    subsystem: 'embedding-cache', operation: 'lookup',
    reads: options.skipCacheRead || !cacheIdentityQualified ? 0 : cacheTexts.length,
    attemptedWrites: 0, committedWrites: 0,
    suppressionReason: options.skipCacheRead ? 'CACHE_READ_DISABLED'
      : !cacheIdentityQualified ? 'EMBEDDING_CACHE_IDENTITY_UNQUALIFIED' : null,
  });

  // Check cache for each text
  const cachedResults = cachedEntries.map((entry) => entry?.vector ?? null);
  const uncachedIndices = cachedResults.map((v, i) => (v === null ? i : -1)).filter((i) => i >= 0);

  // All cached — return immediately
  if (uncachedIndices.length === 0) {
    const validatedCachedResults = validateEmbeddingBatchV1(cachedResults, texts.length);
    const cachedSource = cachedEntries[0]?.source ?? 'http-ollama';
    return {
      vectors: validatedCachedResults,
      model: SERVER_EMBEDDING_MODEL,
      dimension: cachedResults[0]?.length ?? 768,
      source: cachedSource,
      ...(cacheArtifactRevision && cachedEntries.every((entry) => Boolean(
        entry && entry.model === SERVER_EMBEDDING_MODEL
        && (entry.source === 'http-ollama' || entry.source === 'http-ollama-sequential')
      ))
        ? { modelArtifactRevision: cacheArtifactRevision }
        : {}),
      totalMs: Math.round(performance.now() - start),
      cacheHit: true,
      inputRecipes: preparedInputs.map((prepared) => prepared.inputRecipe),
      attempts: [
        {
          transport: cachedSource,
          status: 'cache-hit',
          detail: 'embedding-cache',
        },
      ],
    };
  }

  // Generate only uncached embeddings
  const uncachedTexts = uncachedIndices.map((i) => cacheTexts[i]);
  let newVectors: number[][] | null = null;
  let source: EmbeddingResult['source'] = 'http-ollama';
  let model = SERVER_EMBEDDING_MODEL;

  // Tier 0: dedicated OpenAI-compatible embedding
  // endpoint, if resolveEmbeddingProviderV1() says one is configured.
  if (!newVectors) {
    const { resolveEmbeddingProviderV1 } = await import('$lib/server/embedding/embedding-provider-v1.js');
    const providerV1 = resolveEmbeddingProviderV1();
    if (providerV1.provider === 'llama_cpp_gguf' && providerV1.baseUrl) {
      const llamaStart = performance.now();
      const llamaVecs = await generateViaLlamaEmbed(uncachedTexts);
      if (llamaVecs) {
        newVectors = llamaVecs;
        source = 'http-openai-compatible';
        model = 'embeddinggemma-openai-compatible';
        attempts.push({
          transport: 'http-openai-compatible',
          status: 'success',
          detail: 'dedicated OpenAI-compatible embedding endpoint',
          durationMs: Math.round(performance.now() - llamaStart),
        });
      } else {
        attempts.push({
          transport: 'http-openai-compatible',
          status: 'failed',
          detail: 'dedicated OpenAI-compatible embedding endpoint unavailable',
          durationMs: Math.round(performance.now() - llamaStart),
        });
      }
    }
  }

  // Tier 0.5: :8094 EmbeddingGemma 2 ONNX service (fast local 768-dim batch)
  if (!newVectors) {
    const eg2Start = performance.now();
    const eg2Vecs = await generateViaEg2Onnx8094(uncachedTexts);
    if (eg2Vecs) {
      newVectors = eg2Vecs;
      source = 'onnx-8094';
      model = 'onnx-community/embeddinggemma2-q8';
      attempts.push({
        transport: 'onnx-8094',
        status: 'success',
        detail: 'EG2 ONNX :8094 /embed',
        durationMs: Math.round(performance.now() - eg2Start),
      });
    }
  }

  // Tier 2: gRPC (binary protocol, lowest latency)
  if (!newVectors && ENV.EMBEDDING_GRPC_ENABLED) {
    const grpcStart = performance.now();
    const grpcResult = await generateViaGrpc(uncachedTexts);
    const grpcVectors = grpcResult.vectors;
    if (grpcVectors && grpcVectors.length === uncachedTexts.length && grpcVectors[0]?.length > 0) {
      newVectors = grpcVectors;
      source = 'grpc';
      model = 'embeddinggemma-grpc';
      attempts.push({
        transport: 'grpc',
        status: 'success',
        detail: grpcResult.detail,
        durationMs: Math.round(performance.now() - grpcStart),
      });
    } else {
      attempts.push({
        transport: 'grpc',
        status: 'failed',
        detail: grpcResult.detail ?? 'unavailable',
        durationMs: Math.round(performance.now() - grpcStart),
      });
    }
  } else if (!newVectors) {
    attempts.push({ transport: 'grpc', status: 'skipped', detail: 'disabled by config' });
  }

  // Tier 2: QUIC/NATS (HTTP/3, 0-RTT, multiplexed)
  if (!newVectors && ENV.EMBEDDING_QUIC_ENABLED) {
    const quicStart = performance.now();
    const quicResult = await generateViaQuic(uncachedTexts);
    const quicVectors = quicResult.vectors;
    if (quicVectors && quicVectors.length === uncachedTexts.length && quicVectors[0]?.length > 0) {
      newVectors = quicVectors;
      source = 'quic';
      model = 'embeddinggemma-quic';
      attempts.push({
        transport: 'quic',
        status: 'success',
        detail: quicResult.detail,
        durationMs: Math.round(performance.now() - quicStart),
      });
    } else {
      attempts.push({
        transport: 'quic',
        status: 'failed',
        detail: quicResult.detail ?? 'unavailable',
        durationMs: Math.round(performance.now() - quicStart),
      });
    }
  } else if (!newVectors) {
    attempts.push({ transport: 'quic', status: 'skipped', detail: 'disabled by config' });
  }

  // Tier 3+4: HTTP/Ollama (batch → sequential fallback)
  if (!newVectors) {
    try {
      const httpResult = await generateViaHttp(uncachedTexts, options);
      newVectors = httpResult.vectors;
      source = httpResult.source;
      attempts.push(...httpResult.attempts);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const httpAttempts =
        error instanceof EmbeddingGenerationError
          ? error.attempts
          : [
              {
                transport: 'http-ollama-sequential' as const,
                status: 'failed' as const,
                detail: message,
              },
            ];
      attempts.push(...httpAttempts);
      // Don't throw yet — all tiers, including the ONNX-local tier tried first above, are recorded in `attempts`.
    }
  }

  if (!newVectors) {
    throw new EmbeddingGenerationError('All embedding tiers failed', attempts);
  }

  newVectors = validateEmbeddingBatchV1(newVectors, uncachedIndices.length);

  // Merge cached + new, and cache new results
  const vectors = [...cachedResults] as number[][];
  for (let j = 0; j < uncachedIndices.length; j++) {
    const idx = uncachedIndices[j];
    vectors[idx] = newVectors[j];
  }
  const validatedVectors = validateEmbeddingBatchV1(vectors, texts.length);

  // Validate dimension contract (768-dim canonical for embeddinggemma)
  const dimension = validatedVectors[0]?.length ?? 768;
  if (dimension !== 768) {
    console.warn(
      `[embedding-client] WARNING: Received ${dimension}-dim embedding from ${source}, expected 768-dim. ` +
      `This may indicate a model mismatch or misconfiguration (source: ${model}).`
    );
  }

  // Fire-and-forget cache writes for new embeddings
  if (lookupOnly && uncachedIndices.length > 0) options.recordSideEffect?.({
    subsystem: 'embedding-cache', operation: 'populate-on-miss', reads: 0,
    attemptedWrites: uncachedIndices.length, committedWrites: 0,
    suppressionReason: 'READ_ONLY_CACHE_LOOKUP_ONLY',
  });
  for (let j = 0; !lookupOnly && j < uncachedIndices.length; j++) {
    const cacheIdentity = cacheIdentities[uncachedIndices[j]];
    if (cacheIdentity) {
      setCachedEmbedding(cacheTexts[uncachedIndices[j]], newVectors[j], source, cacheIdentity).catch(() => {});
    }
  }
  if (!lookupOnly && !cacheIdentityQualified && uncachedIndices.length > 0) options.recordSideEffect?.({
    subsystem: 'embedding-cache', operation: 'populate-on-miss', reads: 0,
    attemptedWrites: 0, committedWrites: 0,
    suppressionReason: 'EMBEDDING_CACHE_IDENTITY_UNQUALIFIED',
  });

  return {
    vectors: validatedVectors,
    model,
    dimension,
    source,
    ...(cacheArtifactRevision && model === SERVER_EMBEDDING_MODEL
      && (source === 'http-ollama' || source === 'http-ollama-sequential')
      ? { modelArtifactRevision: cacheArtifactRevision }
      : {}),
    totalMs: Math.round(performance.now() - start),
    cacheHit: false,
    attempts,
    inputRecipes: preparedInputs.map((prepared) => prepared.inputRecipe),
  };
}

/**
 * Generate a single embedding (convenience wrapper).
 */
export async function generateSingleEmbedding(
  text: string,
  options: EmbeddingOptions = {},
): Promise<number[]> {
  const result = await generateEmbeddings([text], options);
  return result.vectors[0];
}

/**
 * Single-text nullable embedding — drop-in replacement for embeddings-simple.generateEmbedding().
 * Returns null on empty input or failure, compatible with null-check call sites.
 */
export async function generateEmbedding(
  text: string,
  options: EmbeddingOptions = {},
): Promise<number[] | null> {
  if (!text?.trim()) return null;
  try {
    const result = await generateEmbeddings([text], options);
    return result.vectors[0] ?? null;
  } catch {
    return null;
  }
}

/**
 * Check gRPC service health.
 */
export async function checkGrpcHealth(): Promise<{
  available: boolean;
  enabled: boolean;
  url: string;
  status?: string;
  device?: string;
}> {
  const base = {
    enabled: ENV.EMBEDDING_GRPC_ENABLED,
    url: ENV.EMBEDDING_GRPC_URL,
  };

  if (!ENV.EMBEDDING_GRPC_ENABLED) {
    return { ...base, available: false };
  }

  const client = await getGrpcClient();
  if (!client) {
    return { ...base, available: false };
  }

  const healthMethod = getGrpcMethod(client, ['health', 'healthCheck', 'Health', 'HealthCheck']);
  if (!healthMethod) {
    return { ...base, available: false, status: 'unavailable' };
  }

  return new Promise((resolve) => {
    const deadline = new Date(Date.now() + 3000);
    const request = healthMethod.name.toLowerCase().includes('healthcheck')
      ? { checkGpu: true, checkRedis: true }
      : { service: 'embedding' };

    healthMethod(request, { deadline }, (err: Error | null, response: any) => {
      if (err) {
        resolve({ ...base, available: false });
        return;
      }
      resolve({
        ...base,
        available: response.healthy === true || response.status === 'healthy',
        status: response.status ?? (response.healthy ? 'healthy' : 'unhealthy'),
        device: response.device ?? (response.gpuAvailable ? 'cuda' : 'cpu'),
      });
    });
  });
}
