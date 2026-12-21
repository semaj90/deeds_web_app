export function assessGoEg2BindingProbeV1(data, { workspaceRevision, projectionRevision, registryRevision, candidateRepresentationId }) {
  const failures = [];
  if (data?.representation_used !== 'embeddinggemma2_768' || data?.representation_fallback_reason)
    failures.push('REPRESENTATION_MISMATCH');
  if (data?.projection_revision !== projectionRevision) failures.push('RESPONSE_PROJECTION_MISMATCH');
  if (!data?.embedding_model_id || !data?.embedding_model_revision) failures.push('MODEL_IDENTITY_MISSING');
  const chunks = Array.isArray(data?.chunks) ? data.chunks : [];
  if (!chunks.length) failures.push('NO_CANDIDATES');
  const seen = new Set();
  let qualifiedChunkCount = 0;
  for (const c of chunks) {
    const valid = c?.canonical_lineage_status === 'QUALIFIED' &&
      c.workspace_revision === workspaceRevision && c.projection_revision === projectionRevision &&
      c.representation_revision === registryRevision && c.representation_id === candidateRepresentationId &&
      typeof c.packet_key === 'string' && c.packet_key.length > 0 &&
      typeof c.source_ref === 'string' && c.source_ref.length > 0 &&
      /^sha256:[a-f0-9]{64}$/.test(c.source_revision ?? '') && Number.isFinite(c.score);
    if (!valid) continue;
    const key = JSON.stringify([c.packet_key, c.source_ref, c.source_revision]);
    if (seen.has(key)) { failures.push('DUPLICATE_CANDIDATE'); continue; }
    seen.add(key);
    qualifiedChunkCount++;
  }
  if (qualifiedChunkCount !== chunks.length) failures.push('CANDIDATE_BINDING_MISMATCH');
  const trace = data?.query_stage_trace;
  if (trace?.pg_reconciled_count !== chunks.length || !Number.isInteger(trace?.qdrant_candidate_count) ||
      trace.qdrant_candidate_count < chunks.length) failures.push('RECONCILIATION_COUNT_MISMATCH');
  return { qualifiedChunkCount, failures };
}
