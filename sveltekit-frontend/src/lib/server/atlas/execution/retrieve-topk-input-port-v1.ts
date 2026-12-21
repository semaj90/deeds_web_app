import { createHash } from 'node:crypto';
import type { SearchRuntimeTopKCallerInputV1 } from './search-runtime-topk-caller-v1.js';
import type { createVerifiedEg2ContextServiceV1 } from './verified-eg2-context-ports-v1.js';

type RetrieveCallback = Parameters<typeof createVerifiedEg2ContextServiceV1>[0]['retrieve'];
type RetrieveArgs = Parameters<RetrieveCallback>[0];

function float32LeSha256Hex(vector: readonly number[]): string | null {
  if (vector.length !== 768) return null;
  const buf = Buffer.alloc(768 * 4);
  for (let i = 0; i < 768; i += 1) {
    const v = vector[i];
    if (typeof v !== 'number' || !Number.isFinite(v)) return null;
    buf.writeFloatLE(v, i * 4);
  }
  return createHash('sha256').update(buf).digest('hex');
}

export interface RetrieveTopKInputPortDepsV1 {
  /**
   * Executor-facing callback (e.g. Go :8100 + SearchRuntimeLiveFeatureJoin) that
   * actually builds the SearchRuntimeTopKCallerInputV1 using the supplied query vector.
   */
  executeRetrieval: (args: RetrieveArgs) => Promise<SearchRuntimeTopKCallerInputV1 | null>;
}

/**
 * Thin, fail-closed adapter for `createVerifiedEg2ContextServiceV1({ retrieve })`.
 *
 * Verifies the exact query-vector digest before and after retrieval, ensures every
 * candidate sourceRef stays within the authorized scope, enforces matching
 * workspaceRevision, representationRevision, and queryRepresentationBinding, and
 * respects AbortSignal cancellation.
 */
export function createRetrieveTopKInputPortV1(deps: RetrieveTopKInputPortDepsV1): RetrieveCallback {
  return async (args: RetrieveArgs): Promise<SearchRuntimeTopKCallerInputV1 | null> => {
    if (args.signal?.aborted) return null;
    const vectorDigest = float32LeSha256Hex(args.queryVector);
    if (!vectorDigest) return null;
    if (vectorDigest !== args.queryRepresentation.vectorDigest) return null;
    if (args.expectedQueryVectorSha256 !== `sha256:${vectorDigest}`) return null;

    const result = await deps.executeRetrieval(args);
    if (!result || args.signal?.aborted) return null;

    const candidates = result.ordinalMap?.candidates ?? [];
    if (candidates.length === 0) return null;
    if (result.ordinalMap.workspaceRevision !== args.scope.workspaceRevision) return null;
    if (!result.representationRevision?.trim()) return null;
    if (candidates.some((c) => c.semanticRevision !== null && c.semanticRevision !== result.representationRevision)) {
      return null;
    }

    const binding = result.queryRepresentationBinding;
    if (
      !binding
      || binding.representationId !== args.queryRepresentation.representationId
      || binding.modelRevision !== args.queryRepresentation.modelRevision
      || binding.recipeRevision !== args.queryRepresentation.recipeRevision
      || binding.queryDigest !== args.queryRepresentation.queryDigest
      || binding.vectorDigest !== vectorDigest
    ) {
      return null;
    }

    const allowedSources = new Set(args.scope.allowedSourceRefs);
    if (candidates.some((c) => !allowedSources.has(c.sourceRef))) return null;

    return result;
  };
}
