/** Read-only graph-to-candidate join. Graph nodes may share a packet ordinal. */
export function crosswalkGraphCandidateSourcesV1({ manifest, nodes, candidateMap }) {
  if (!manifest?.workspaceRevision || !manifest.graphRevision ||
      candidateMap?.workspaceRevision !== manifest.workspaceRevision ||
      !candidateMap.ordinalMapChecksum || !Array.isArray(candidateMap.candidates)) {
    throw new Error('GRAPH_CANDIDATE_SCOPE_MISMATCH');
  }
  const byPacket = new Map();
  const ordinals = new Set();
  for (const candidate of candidateMap.candidates) {
    if (!candidate.packetKey || !Number.isSafeInteger(candidate.candidateOrdinal) ||
        candidate.candidateOrdinal < 0 || ordinals.has(candidate.candidateOrdinal) ||
        byPacket.has(candidate.packetKey)) throw new Error('GRAPH_CANDIDATE_IDENTITY_AMBIGUOUS');
    ordinals.add(candidate.candidateOrdinal);
    byPacket.set(candidate.packetKey, candidate);
  }
  const seen = new Set();
  return nodes.map((node) => {
    if (!node.graph_node_key || seen.has(node.graph_node_key)) throw new Error('GRAPH_NODE_IDENTITY_AMBIGUOUS');
    seen.add(node.graph_node_key);
    const candidate = byPacket.get(node.packet_key);
    let reason = null;
    if (!candidate) reason = 'PACKET_NOT_IN_CANDIDATE_MAP';
    else if (!node.workspace_revision || node.workspace_revision !== manifest.workspaceRevision ||
      candidate.workspaceRevision !== manifest.workspaceRevision) reason = 'WORKSPACE_REVISION_MISMATCH';
    else if (!node.source_ref || node.source_ref !== candidate.sourceRef) reason = 'SOURCE_REF_MISMATCH';
    else if (!node.source_revision || node.source_revision !== candidate.sourceRevision) reason = 'SOURCE_REVISION_MISMATCH';
    return {
      graphOrdinal: node.gpu_node_id, graphNodeKey: node.graph_node_key,
      packetKey: node.packet_key ?? null, candidateOrdinal: reason ? null : candidate.candidateOrdinal,
      sourceRef: node.source_ref ?? null, sourceRevision: node.source_revision ?? null, reason,
      candidateGraphRevision: candidate?.graphRevision ?? null,
      graphRevisionMatches: candidate?.graphRevision === manifest.graphRevision,
    };
  });
}
