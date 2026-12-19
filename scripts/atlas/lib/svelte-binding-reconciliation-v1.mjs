export function reconcileSvelteBindingEvidenceV1(proposal, membership, eg2) {
  const index = rows => {
    const map = new Map();
    for (const row of rows) {
      if (!row.chunkRowId || map.has(row.chunkRowId)) throw Error('DUPLICATE_OR_MISSING_CHUNK_ID');
      map.set(row.chunkRowId,row);
    }
    return map;
  };
  const proposed = index(proposal.rows.filter(r => r.disposition === 'BIND_PROPOSAL'));
  const members = index(membership.results), vectors = index(eg2.results);
  if (members.size !== proposed.size || vectors.size !== proposed.size ||
      [...proposed.keys()].some(id => !members.has(id) || !vectors.has(id))) throw Error('COHORT_IDENTITY_MISMATCH');
  return [...proposed.values()].map(row => {
    const member = members.get(row.chunkRowId), vector = vectors.get(row.chunkRowId);
    const blockers = [];
    if (member.status !== 'HISTORICAL_MEMBERSHIP_VERIFIED') blockers.push(member.status);
    if (vector.status !== 'HISTORICAL_EG2_RECEIPT_VERIFIED') blockers.push(vector.status);
    return { chunkRowId:row.chunkRowId, sourceRef:row.sourceRef, sourceRevision:row.sourceRevision,
      disposition:blockers.length ? 'REVIEW' : 'TARGET_ADMISSION_REVIEW', blockers };
  });
}
