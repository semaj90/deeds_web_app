/**
 * turbovec-prefilter.ts
 * Thin client for the configured TurboVec ANN sidecar.
 * Wraps /prefilter and /search endpoints with a configurable timeout + graceful fallback.
 */

import { ENV } from '$lib/server/env.server.js';
import { z } from 'zod';
import { turbovecGrpcSearch, type TurboVecCandidateIdentity } from '$lib/server/grpc/turbovec-cuda-client.js';

export interface TurboVecPrefilterResult {
  clusterIds: number[];
  centroidScores: Record<string, number>;
  backend: 'python' | 'js' | 'offline';
  durationMs: number;
}

export interface TurboVecSearchResult {
  candidates: Array<{
    id: string;
    score: number;
    cluster: number;
    /** Provenance only; absent means this executor result is not promotion-eligible. */
    identity?: TurboVecCandidateIdentity;
  }>;
  backend: 'python' | 'js' | 'offline';
  durationMs: number;
}

const EMPTY_PREFILTER: TurboVecPrefilterResult = {
  clusterIds: [],
  centroidScores: {},
  backend: 'offline',
  durationMs: 0,
};

const EMPTY_SEARCH: TurboVecSearchResult = {
  candidates: [],
  backend: 'offline',
  durationMs: 0,
};

const optionalIdentityString = z.string().trim().min(1).nullable().optional();
const turboVecCandidateIdentitySchema = z.object({
  symbolVersionId: optionalIdentityString,
  packetKey: optionalIdentityString,
  sourceRef: optionalIdentityString,
  contentHash: optionalIdentityString,
  sourceRevision: optionalIdentityString,
  workspaceRevision: optionalIdentityString,
  namespace: optionalIdentityString,
});

const turboVecHttpCandidateSchema = z.object({
  id: z.union([z.string().trim().min(1), z.number().finite()]).transform(String),
  score: z.number().finite(),
  cluster: z.number().int().nonnegative().optional().default(0),
  identity: turboVecCandidateIdentitySchema.optional(),
});

const turboVecHttpSearchSchema = z.object({
  candidates: z.array(z.unknown()),
  backend: z.enum(['python', 'js', 'offline']).optional(),
});

function sidecarUrl(baseUrl?: string): string {
  return baseUrl ?? ENV.TURBOVEC_SIDECAR;
}

/**
 * Call /prefilter — returns top cluster IDs for injecting into a Qdrant `must` filter.
 * Times out after `opts.timeoutMs` (default 250ms). Returns empty result on failure.
 */
export async function turbovecPrefilter(
  embedding: Float32Array | number[],
  opts: { topClusters?: number; timeoutMs?: number } = {}
): Promise<TurboVecPrefilterResult> {
  const t0 = Date.now();
  const timeoutMs = opts.timeoutMs ?? 250;
  try {
    const res = await fetch(`${sidecarUrl()}/prefilter`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        vector: Array.from(embedding),
        topClusters: opts.topClusters ?? 5,
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return EMPTY_PREFILTER;
    const data = await res.json();
    return {
      clusterIds: data.clusterIds ?? [],
      centroidScores: data.centroidScores ?? {},
      backend: data.backend ?? 'js',
      durationMs: Date.now() - t0,
    };
  } catch {
    return { ...EMPTY_PREFILTER, durationMs: Date.now() - t0 };
  }
}

/**
 * Call /search — returns ANN candidate point IDs for score-boosting (not hard filtering).
 * Times out after `opts.timeoutMs` (default 300ms). Returns empty result on failure.
 */
export async function turbovecSearch(
  embedding: Float32Array | number[],
  opts: { topK?: number; timeoutMs?: number; baseUrl?: string; useGrpc?: boolean } = {}
): Promise<TurboVecSearchResult> {
  const t0 = Date.now();
  const topK = opts.topK ?? 200;

  if (opts.useGrpc ?? ENV.TURBOVEC_SIDECAR_GRPC_ENABLED) {
    try {
      const grpcResult = await turbovecGrpcSearch(embedding, topK);
      if (grpcResult) {
        return {
          candidates: (grpcResult.candidates ?? []).map(c => ({
            id: c.id,
            score: c.score,
            cluster: c.clusterId,
            ...(c.identity ? { identity: c.identity } : {}),
          })),
          backend: (grpcResult.backend ?? 'grpc') as any,
          durationMs: Date.now() - t0,
        };
      }
    } catch (err) {
      console.warn('[turbovec-prefilter] gRPC search failed, falling back to HTTP:', err);
    }
  }

  const timeoutMs = opts.timeoutMs ?? 300;
  try {
    const res = await fetch(`${sidecarUrl(opts.baseUrl)}/search`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        vector: Array.from(embedding),
        topK,
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return EMPTY_SEARCH;
    const data: unknown = await res.json();
    const response = turboVecHttpSearchSchema.safeParse(data);
    if (!response.success) {
      return { ...EMPTY_SEARCH, durationMs: Date.now() - t0 };
    }
    const candidates = response.data.candidates.flatMap((candidate) => {
      const parsed = turboVecHttpCandidateSchema.safeParse(candidate);
      return parsed.success ? [{ ...parsed.data, id: String(parsed.data.id) }] : [];
    });
    return {
      candidates,
      backend: response.data.backend ?? 'js',
      durationMs: Date.now() - t0,
    };
  } catch {
    return { ...EMPTY_SEARCH, durationMs: Date.now() - t0 };
  }
}

/**
 * Health check — returns sidecar status or null if offline.
 */
const turboVecHealthSchema = z.object({
  ok: z.boolean(),
  indexed: z.number().int().nonnegative(),
  dim: z.number().int().positive(),
  bits: z.number().int().positive(),
  backend: z.string().min(1).max(128).nullable().optional().default(null),
  turbovec: z.boolean().nullable().optional().default(null),
  source: z.string().min(1).max(128).nullable().optional().default(null),
  collection: z.string().min(1).max(256).nullable().optional().default(null),
  representationId: z.string().min(1).max(256).nullable().optional().default(null),
  role: z.string().min(1).max(128).nullable().optional().default(null),
});

export type TurboVecHealth = z.infer<typeof turboVecHealthSchema>;

export async function turbovecHealth(): Promise<TurboVecHealth | null> {
  try {
    const res = await fetch(`${sidecarUrl()}/health`, {
      signal: AbortSignal.timeout(5_000),
    });
    if (!res.ok) return null;
    const parsed = turboVecHealthSchema.safeParse(await res.json());
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
