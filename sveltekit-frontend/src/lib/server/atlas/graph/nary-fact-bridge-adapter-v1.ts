import {
  NaryFactProposalV1Schema,
  verifyNaryFactProposalChecksumV1,
  type NaryFactProposalV1,
} from './nary-fact-proposal-v1.js';

/**
 * Pure adapter: NaryFactProposalV1 -> the snake_case fact shape that
 * python/atlas_compute/concept_tile_bridge_v1.py `parse_fact` consumes.
 * No IO. Fails closed: the checksum is recomputed here, and only ADMITTED
 * proposals pass. canonicalAuthority stays false; this is not admission.
 */
export interface BridgeFactV1 {
  fact_id: string;
  graph_revision: string;
  checksum: string;
  participant_ids: string[];
  participant_roles: string[];
  evidence_refs: string[];
}

export function naryProposalToBridgeFactV1(input: NaryFactProposalV1): BridgeFactV1 {
  const proposal = NaryFactProposalV1Schema.parse(input);
  if (!verifyNaryFactProposalChecksumV1(proposal)) throw new Error('NARY_BRIDGE_CHECKSUM_MISMATCH');
  if (proposal.admission !== 'ADMITTED') throw new Error(`NARY_BRIDGE_NOT_ADMITTED:${proposal.admission}`);
  return {
    fact_id: `nary:${proposal.proposalChecksum}`,
    graph_revision: proposal.graphRevision,
    checksum: proposal.proposalChecksum,
    participant_ids: proposal.participants.map((p) => p.canonicalId),
    participant_roles: proposal.participants.map((p) => p.role),
    evidence_refs: [...proposal.evidenceRefs],
  };
}
