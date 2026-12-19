import { compileOrdinalEpochGateV1, type OrdinalEpochReplayV1 } from '../workspace/ordinal-epoch-replay-v1.js';

export type GoOrdinalReadFenceV1 = {
  state: OrdinalEpochReplayV1;
  readCurrent: () => Promise<Parameters<typeof compileOrdinalEpochGateV1>[1]>;
  readAuthorizedCandidateIds: () => Promise<readonly string[]>;
};

/** Re-read authority for each boundary. No cached authorization is sufficient. */
export async function readGoOrdinalScopeV1(fence: GoOrdinalReadFenceV1, workspaceId: string, workspaceRevision: string) {
  const gate = compileOrdinalEpochGateV1(fence.state, await fence.readCurrent());
  if (fence.state.head.workspaceId !== workspaceId || gate.workspaceRevision !== workspaceRevision) {
    throw new Error('ATLAS_GO_ORDINAL_SCOPE_MISMATCH');
  }
  const rows = fence.state.ordinalMap.candidates;
  const eligible = new Set(gate.filterTileOrdinals(rows.map(r => r.candidateOrdinal), rows.length));
  const authorized = new Set(await fence.readAuthorizedCandidateIds());
  // Authorization may take time; reject a head change during that read.
  compileOrdinalEpochGateV1(fence.state, await fence.readCurrent());
  const byId = new Map(rows.filter(r => eligible.has(r.candidateOrdinal) && r.sourceRef && authorized.has(r.canonicalId))
    .map(r => [r.canonicalId, r]));
  const revisionByRef: Record<string, string> = {};
  const packetKeys = new Set<string>();
  for (const row of byId.values()) {
    if (!row.sourceRef || !row.packetKey || (revisionByRef[row.sourceRef] && revisionByRef[row.sourceRef] !== row.sourceRevision)) {
      throw new Error('ATLAS_GO_ORDINAL_SOURCE_AMBIGUOUS');
    }
    revisionByRef[row.sourceRef] = row.sourceRevision;
    packetKeys.add(row.packetKey);
  }
  if (!byId.size || Object.keys(revisionByRef).length > 768 || packetKeys.size > 768) {
    throw new Error('ATLAS_GO_ORDINAL_SCOPE_EMPTY_OR_TOO_LARGE');
  }
  return { byId, revisionByRef, packetKeys: [...packetKeys] };
}
