import { createHash } from 'node:crypto';

/** Validate the persisted proposal before the historical promotion writer opens a connection. */
export function validatePacketMembershipFreezeV1(proposal) {
  const current = proposal?.schema === 'atlas.pkt-lineage-current-single-chunk-frozen-proposal.v1';
  const legacy = proposal?.schema === 'atlas.pkt-lineage-09-frozen-proposal.v1';
  const rows = proposal?.proposedMembershipRows;
  if ((!current && !legacy) || proposal.mode !== 'READ_ONLY_PROPOSAL_FREEZE' ||
      proposal.writesPerformed !== false || !Array.isArray(rows) || !rows.length ||
      proposal.proposedMembershipRowCount !== rows.length) throw Error('MEMBERSHIP_FREEZE_EMPTY_OR_INVALID');
  const ordered = legacy ? [...rows].sort((a,b)=>(a.packetKey+a.canonicalChunkId).localeCompare(b.packetKey+b.canonicalChunkId)) : rows;
  const checksum = 'sha256:' + createHash('sha256').update(JSON.stringify(ordered)).digest('hex');
  if (checksum !== proposal.proposedMembershipSetChecksum) throw Error('MEMBERSHIP_FREEZE_CHECKSUM_MISMATCH');
  const pairs = new Set(), chunkIds = new Set();
  for (const row of rows) {
    if (!row || !['packetKey','canonicalChunkId','chunkRowId','sourceRef','sourceNamespace',
      'sourceRevision','lineageProducerRevision'].every(k=>typeof row[k]==='string' && row[k].trim()) ||
      !/^sha256:[a-f0-9]{64}$/.test(row.sourceRevision) || row.revisionStatus !== 'PROVEN' ||
      !['EXACT_SINGLE_MEMBER','EXACT_MULTI_MEMBER'].includes(row.membershipStatus) ||
      !Array.isArray(row.evidenceRefs) || !row.evidenceRefs.length ||
      row.evidenceRefs.some(ref=>typeof ref!=='string' || !ref.trim())) throw Error('MEMBERSHIP_FREEZE_ROW_INVALID');
    const pair = JSON.stringify([row.packetKey,row.canonicalChunkId]);
    if (pairs.has(pair) || chunkIds.has(row.chunkRowId)) throw Error('MEMBERSHIP_FREEZE_DUPLICATE');
    pairs.add(pair); chunkIds.add(row.chunkRowId);
  }
  return {rows:rows.length,checksum};
}
