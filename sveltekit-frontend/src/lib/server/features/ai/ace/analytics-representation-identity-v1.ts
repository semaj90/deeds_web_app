export type AceAnalyticsRepresentationIdentityV1 = {
  representationId: 'semantic_768' | 'semantic_768_eg2_trt_rtx_v1' | null;
  modelRevision: string | null;
};

/**
 * Reads identity only from an explicit executor envelope. Arbitrary Qdrant
 * payload fields and mixed-lane query metadata are not representation proof.
 */
export function readAceAnalyticsRepresentationV1(
  input: Record<string, unknown>,
): AceAnalyticsRepresentationIdentityV1 {
  const identity = input.analyticsRepresentationIdentity;
  if (!identity || typeof identity !== 'object' || Array.isArray(identity)) {
    return { representationId: null, modelRevision: null };
  }
  const envelope = identity as Record<string, unknown>;
  if (envelope.qualified !== true) return { representationId: null, modelRevision: null };

  const representationId = envelope.representationId;
  if (representationId !== 'semantic_768' && representationId !== 'semantic_768_eg2_trt_rtx_v1') {
    return { representationId: null, modelRevision: null };
  }
  const rawRevision = envelope.modelRevision;
  const modelRevision = typeof rawRevision === 'string' && rawRevision.trim() ? rawRevision : null;
  if (representationId === 'semantic_768_eg2_trt_rtx_v1' && !modelRevision) {
    return { representationId: null, modelRevision: null };
  }

  return { representationId, modelRevision };
}
