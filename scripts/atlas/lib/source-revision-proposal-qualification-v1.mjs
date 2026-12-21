import { assessExactSourceSealV1, matchesSourceRunOwnerV1 } from './current-source-evidence-authority-selector.mjs';

// The selector's sourceRef is meaningful only within its bound workspace and
// namespace. A matching file digest alone never grants source authority.
export function createSourceRevisionQualifierV1({ selector, owner }) {
  const seal = assessExactSourceSealV1(selector);
  if (seal.admission !== 'CURRENT_SOURCE_AUTHORITY_PROVEN' || !matchesSourceRunOwnerV1(owner, selector)) {
    return () => ({ proven: false, reason: 'CURRENT_SOURCE_AUTHORITY_UNPROVEN', workspaceRevision: null });
  }
  const selected = selector.selection;
  const ns = selected.namespace;
  if (ns?.schema !== 'atlas.source-namespace.v1' || ns.workspaceId !== selected.workspaceId ||
      ns.bindingRevision !== selected.workspaceRevision || ns.provenance !== 'REVISION_BOUND' ||
      !ns.repositoryId) {
    return () => ({ proven: false, reason: 'SOURCE_NAMESPACE_MISMATCH', workspaceRevision: null });
  }
  const workspaceRevision = selected.workspaceRevision;
  const namespace = `workspace:${selected.workspaceId}`;
  const sources = new Map(selected.sources.map(s => [s.sourceRef, s.sourceRevision]));
  return (row, currentHash) => {
  if (row.source_namespace !== namespace) {
    return { proven: false, reason: 'SOURCE_NAMESPACE_MISMATCH', workspaceRevision: null };
  }
  if (!sources.has(row.source_ref) || sources.get(row.source_ref) !== row.source_revision ||
      currentHash !== row.source_revision || row.revision_status !== 'PROVEN') {
    return { proven: false, reason: 'SOURCE_MEMBERSHIP_OR_BYTES_MISMATCH', workspaceRevision: null };
  }
  if (row.exact_packet_binding !== true || row.packet_identity_count !== 1 || row.conflicting_revision_count !== 0 ||
      (row.atlas_packets_current_source_revision != null &&
       row.atlas_packets_current_source_revision !== row.source_revision)) {
    return { proven: false, reason: 'PACKET_IDENTITY_UNPROVEN', workspaceRevision: null };
  }
  return { proven: true, reason: 'EXACT_SOURCE_MEMBERSHIP', workspaceRevision };
  };
}

export function qualifySourceRevisionProposalV1({ selector, owner, row, currentHash }) {
  return createSourceRevisionQualifierV1({ selector, owner })(row, currentHash);
}
