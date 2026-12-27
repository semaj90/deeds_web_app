/** Validate only revision and identity bindings; source-byte span proof is a later gate. */
export function currentSourceChunkCohortViolationsV2(row) {
  const violations = [];
  if (!row.sourceRef || !row.sourceRevision || !row.workspaceRevision || !row.sourceContentDigest) {
    violations.push('SOURCE_BINDING_INCOMPLETE');
  }
  if (!row.chunkRowId || row.physicalChunkRowId !== row.chunkRowId) violations.push('PHYSICAL_CHUNK_ID_MISMATCH');
  if (!row.canonicalChunkId || !row.chunkId || !row.chunkContentHash) violations.push('CHUNK_IDENTITY_INCOMPLETE');
  if (row.revisionStatus !== 'PROVEN') violations.push('REVISION_STATUS_NOT_PROVEN');
  if (!row.packetSourceRef || !row.packetSourceRevision || !row.packetWorkspaceRevision) violations.push('PACKET_IDENTITY_MISSING');
  if (row.packetSourceRef !== row.sourceRef || row.packetSourceRevision !== row.sourceRevision) {
    violations.push('PACKET_SOURCE_BINDING_MISMATCH');
  }
  if (row.packetWorkspaceRevision !== row.workspaceRevision) violations.push('PACKET_WORKSPACE_BINDING_MISMATCH');
  if (row.chunkSourceRef !== row.sourceRef || row.chunkSourceRevision !== row.sourceRevision) {
    violations.push('CHUNK_SOURCE_BINDING_MISMATCH');
  }
  if (row.chunkWorkspaceRevision !== row.workspaceRevision) violations.push('CHUNK_WORKSPACE_BINDING_MISMATCH');
  if (!row.packetLineageBindingChecksum || !row.chunkLineageBindingChecksum ||
      row.packetLineageBindingChecksum !== row.chunkLineageBindingChecksum) {
    violations.push('PACKET_CHUNK_BINDING_CHECKSUM_MISMATCH');
  }
  if (!row.lineageProducerRevision || !row.representationRevision) {
    violations.push('CHUNK_REPRESENTATION_BINDING_MISSING');
  }
  return violations;
}

