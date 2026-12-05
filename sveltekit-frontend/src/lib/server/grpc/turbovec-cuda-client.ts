/**
 * turbovec-cuda-client.ts — gRPC client for TurboVecService (port 50062)
 *
 * ANN index search + optional orthogonal transform. The live :50062 bridge also
 * CUDA-backed tensor ops are exposed separately as GpuBridgeService by the
 * same process. ANN Search depends on the Python/ANN sidecar being loaded
 * from Qdrant; tensor ops can still be healthy when indexed=0.
 *
 * Transport boundary: gRPC = typed high-throughput vector/index calls only.
 * JSON-RPC at :8792 handles agent/tool/debug calls (turbovec-prefilter.ts).
 */
import { ENV } from '$lib/server/env.server.js';
import { buildGrpcClientChannelOptions } from './client-options.js';

// Lazy telemetry: import dynamically to allow graceful fallback if module unavailable
async function tryEmitTelemetry(event: any): Promise<void> {
  try {
    const { emitTelemetry } = await import('$lib/server/telemetry/gpu-telemetry.js');
    await emitTelemetry(event);
  } catch {
    // Telemetry unavailable; continue without it (non-critical)
  }
}

// ── Public types ──────────────────────────────────────────────────────────────

export interface TurboVecHealthResponse {
  ok: boolean;
  indexed: number;
  dim: number;
  bits: number;
  backend: string;
}

export interface TurboVecGrpcCandidate {
  id: string;
  score: number;
  clusterId: number;
  /** Optional provenance copied from the derived ANN index projection. */
  identity?: TurboVecCandidateIdentity;
}

export interface TurboVecCandidateIdentity {
  symbolVersionId?: string | null;
  packetKey?: string | null;
  sourceRef?: string | null;
  contentHash?: string | null;
  sourceRevision?: string | null;
  workspaceRevision?: string | null;
  namespace?: string | null;
  canonicalChunkId?: string | null;
  sourceId?: string | null;
  representationId?: string | null;
  representationRevision?: number | null;
  modelRevision?: string | null;
  inputSha256?: string | null;
  indexGenerationId?: string | null;
  ordinalMapChecksum?: string | null;
}

export interface TurboVecGrpcSearchResponse {
  candidates: TurboVecGrpcCandidate[];
  backend: string;
  indexed: number;
}

export interface TurboVecGrpcTransformResponse {
  projectedVectors: number[];
  count: number;
  outDim: number;
}

export interface TurboVecGrpcUpsertRecord {
  id: string;
  vector: number[] | Float32Array;
  featureId?: string;
  communityId?: number;
  tags?: string[];
}

export interface TurboVecGrpcUpsertResponse {
  indexed: number;
  inserted: number;
  updated: number;
  backend: string;
}

// ── Client singleton ──────────────────────────────────────────────────────────

let _client: any = null;
let _loadFailed = false;
let _retryAt = 0;
let _failLogged = false;

async function getClient(): Promise<any> {
  if (_loadFailed) {
    if (Date.now() < _retryAt) return null;
    _loadFailed = false;
    _client = null;
  }
  if (_client) return _client;

  try {
    const grpc = await import('@grpc/grpc-js');
    const protoLoader = await import('@grpc/proto-loader');
    const { resolve } = await import('path');

    // ANN uses the canonical split proto. GPU tensor methods are owned by the
    // separate gpu-bridge-client and GpuBridgeService contract.
    const PROTO_PATH = resolve(process.cwd(), '../proto/active/turbovec.proto');

    const packageDefinition = await protoLoader.load(PROTO_PATH, {
      keepCase: false,
      longs: Number,
      enums: String,
      defaults: true,
      oneofs: true,
    });

    const descriptor = grpc.loadPackageDefinition(packageDefinition) as Record<string, any>;
    const pkg = descriptor['turbovec'] as Record<string, any>;
    const TurboVecService = pkg['TurboVecService'] as new (
      address: string,
      credentials: any,
      options?: Record<string, any>
    ) => any;

    _client = new TurboVecService(
      ENV.TURBOVEC_SIDECAR_GRPC_URL,
      grpc.credentials.createInsecure(),
      buildGrpcClientChannelOptions({
        maxConnectionIdleMs: 300_000,
        maxSendMessageLength: 32 * 1024 * 1024,
        maxReceiveMessageLength: 32 * 1024 * 1024,
      })
    );

    return _client;
  } catch (err) {
    if (!_failLogged) {
      console.warn(
        '[turbovec-cuda-client] gRPC init failed, will retry in 30s:',
        (err as Error).message
      );
      _failLogged = true;
    }
    _loadFailed = true;
    _retryAt = Date.now() + 30_000;
    return null;
  }
}

function grpcCall<T>(
  client: any,
  method: string,
  req: Record<string, unknown>,
  deadlineMs = 2000
): Promise<T | null> {
  return new Promise((resolve) => {
    client[method](
      req,
      { deadline: Date.now() + deadlineMs },
      (err: Error | null, response: T) => {
        if (err) {
          console.warn(`[turbovec-cuda-client] ${method} error:`, err.message);
          resolve(null);
        } else {
          resolve(response);
        }
      }
    );
  });
}

// ── Exported methods ──────────────────────────────────────────────────────────

export async function turbovecGrpcHealth(): Promise<TurboVecHealthResponse | null> {
  const client = await getClient();
  if (!client) return null;
  return grpcCall<TurboVecHealthResponse>(client, 'health', {}, 3000);
}

export async function turbovecGrpcSearch(
  queryVector: number[] | Float32Array,
  topK = 200,
  transformId = ''
): Promise<TurboVecGrpcSearchResponse | null> {
  const telemetryStart = Date.now();
  const client = await getClient();
  if (!client) {
    await tryEmitTelemetry({
      kernel_name: 'turbovecSearch',
      gpu_backend: 'cpu_fallback',
      operation: 'ann_search',
      candidate_count: topK,
      input_dim: queryVector.length,
      output_dim: topK,
      fallback_used: true,
      error_code: 'grpc_client_unavailable',
      duration_ms: Date.now() - telemetryStart,
      rpc_transport: 'grpc'
    });
    return null;
  }

  const response = await grpcCall<TurboVecGrpcSearchResponse>(
    client,
    'search',
    { queryVector: Array.from(queryVector), topK, transformId },
    2000
  );

  await tryEmitTelemetry({
    kernel_name: 'turbovecSearch',
    gpu_backend: response ? 'simd' : 'cpu_fallback',
    operation: 'ann_search',
    candidate_count: topK,
    input_dim: queryVector.length,
    output_dim: response?.candidates.length ?? topK,
    fallback_used: !response,
    error_code: response ? undefined : 'grpc_call_failed',
    duration_ms: Date.now() - telemetryStart,
    rpc_transport: 'grpc'
  });

  return response;
}

/**
 * Upsert vectors into the live TurboVec sidecar index.
 * NOTE: The gRPC bridge stub is read-only — returns {indexed:0, backend:'bridge:read-only'}.
 * New packets reach TurboVec by being written to Qdrant first; the sidecar rebuilds
 * from Qdrant on next restart. This method is wired for future direct-ingest support.
 */
export async function turbovecGrpcUpsert(
  records: TurboVecGrpcUpsertRecord[],
  deadlineMs = 30_000
): Promise<TurboVecGrpcUpsertResponse | null> {
  const client = await getClient();
  if (!client) return null;
  const payload = records.map((r) => ({
    id: r.id,
    vector: Array.from(r.vector),
    featureId: r.featureId ?? '',
    communityId: r.communityId ?? 0,
    tags: r.tags ?? [],
  }));
  return grpcCall<TurboVecGrpcUpsertResponse>(client, 'upsert', { records: payload }, deadlineMs);
}

export async function turbovecGrpcTransform(
  vectors: number[] | Float32Array,
  count: number,
  inDim = 768,
  outDim = 64,
  transformId = ''
): Promise<TurboVecGrpcTransformResponse | null> {
  const telemetryStart = Date.now();
  const client = await getClient();
  if (!client) {
    await tryEmitTelemetry({
      kernel_name: 'turbovecTransform',
      gpu_backend: 'cpu_fallback',
      operation: 'orthogonal_transform',
      candidate_count: count,
      input_dim: inDim,
      output_dim: outDim,
      fallback_used: true,
      error_code: 'grpc_client_unavailable',
      duration_ms: Date.now() - telemetryStart,
      rpc_transport: 'grpc'
    });
    return null;
  }

  const response = await grpcCall<TurboVecGrpcTransformResponse>(
    client,
    'transform',
    { vectors: Array.from(vectors), count, inDim, outDim, transformId },
    5000
  );

  await tryEmitTelemetry({
    kernel_name: 'turbovecTransform',
    gpu_backend: response ? 'simd' : 'cpu_fallback',
    operation: 'orthogonal_transform',
    candidate_count: count,
    input_dim: inDim,
    output_dim: outDim,
    fallback_used: !response,
    error_code: response ? undefined : 'grpc_call_failed',
    duration_ms: Date.now() - telemetryStart,
    rpc_transport: 'grpc'
  });

  return response;
}
