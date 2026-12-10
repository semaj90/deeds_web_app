// Separates three conditions the Go Retrieval /health payload reports in one response:
//   liveness            - the process answered
//   dependencyHealth    - required backends connected (this is what top-level `status` reflects)
//   capability          - a retrieval representation is actually qualified for production use
// `status: "healthy"` and `readiness_state: "READY_EG2"` do NOT imply a qualified representation.
// Consumers pick the capability they need; Graphify structural-only work needs none of them.

export function classifyGoRetrievalHealth(data) {
  const d = data && typeof data === 'object' ? data : {};
  const dependencyHealth =
    d.status === 'healthy' &&
    d.embeddingServiceUp === true &&
    d.pgvectorConnected === true &&
    d.qdrantConnected === true;
  const eg2 = d.representations?.['embeddinggemma2-trt-rtx-code-retrieval-doc-v1'];
  const capability = {
    // EG1 lane: qualified only when the receipt policy is configured.
    semantic768: d.codebase_search?.ready === true && d.representations?.semantic_768?.ready === true,
    // EG2 lane: reachable (`eg2_search.ready`) is not the same as production-ready.
    eg2Reachable: d.eg2_search?.ready === true,
    eg2Production: d.eg2_search?.ready === true && eg2?.production_ready === true,
  };
  const reasons = [];
  if (!capability.semantic768 && d.codebase_search?.reason) reasons.push(`semantic_768:${d.codebase_search.reason}`);
  if (capability.eg2Reachable && !capability.eg2Production) reasons.push('eg2:NOT_PRODUCTION_READY');
  return { liveness: true, dependencyHealth, capability, unqualifiedReasons: reasons };
}

/** Suffix for human-readable messages; empty when every lane is qualified. */
export function capabilityNote(classified) {
  const c = classified.capability;
  if (c.semantic768 || c.eg2Production) return '';
  return ` — retrieval capability UNQUALIFIED (${classified.unqualifiedReasons.join(', ') || 'unknown'}); not valid for production semantic search`;
}
