import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';

const sha = b => createHash('sha256').update(b).digest('hex');
const read = path => readFileSync(`.tmp/review/${path}`);
const identityBytes=read('wave48-chunk-identity-proposal-v1.json'), reviewBytes=read('wave48-rebuild-cas-review-v1.json');
const namespaceBytes=read('wave48-execution-namespace-audit-v2.json'), namespaces=JSON.parse(namespaceBytes);
const ids=JSON.parse(identityBytes), review=JSON.parse(reviewBytes), payload=JSON.parse(read('wave48-lineage-cas-payload-v2.json'));
if (payload.schema!=='atlas.wave48.lineage-cas-payload.v2' || payload.mode!=='PROPOSAL_ONLY' ||
    payload.historicalNamespaceEvidenceSha256!==sha(namespaceBytes) || namespaces.planSha256!==ids.planSha256 ||
    payload.identityReportSha256!==sha(identityBytes) || payload.preimageReviewSha256!==sha(reviewBytes) ||
    payload.planSha256!==ids.planSha256 || payload.planSha256!==review.planSha256 ||
    payload.packetSetSha256!==sha(JSON.stringify(payload.packets)) || payload.packets.length!==8 ||
    new Set(payload.packets.map(p=>p.packetKey)).size!==8 || payload.canonicalWrites!==false ||
    payload.canonicalAuthority!==false || payload.productionAdmission!==false || payload.trainingEligible!==false)
  throw Error('PAYLOAD_BINDING');
let count=0;
for (const p of payload.packets) {
  const source=ids.packets.find(x=>x.packetKey===p.packetKey), old=review.proposals.find(x=>x.packetKey===p.packetKey);
  const ns=namespaces.results.find(x=>x.packetKey===p.packetKey);
  if (!source || !old || !isDeepStrictEqual(p.expectedOld,old.expectedOld) || p.executionEligible!==false ||
      old.executionEligible!==false || !isDeepStrictEqual(p.requiredGates,old.requires) ||
      p.intendedMemberships.length!==source.chunks.length || source.sourceNamespace!==null ||
      !ns?.namespaceEvidenceComplete || ns.sourceRef!==source.sourceRef || ns.trustedWorkspaceAdmission!==false) throw Error('PREIMAGE_BINDING');
  for (const [i,m] of p.intendedMemberships.entries()) {
    const c=source.chunks[i];
    if (m.canonicalChunkId!==c.canonicalChunkId || m.proposedQdrantId!==c.proposedQdrantId ||
        m.sourceRef!==source.sourceRef || m.sourceRevision!==source.sourceRevision || m.sourceNamespace!==null ||
        m.historicalNamespaceCandidate!==ns.namespaceCandidate ||
        m.chunkRowId!==null || m.revisionStatus!==null || m.lineageProducerRevision!==null ||
        m.proposedOrdinal!==c.ordinal || m.proposedContentHash!==c.proposedContentHash ||
        m.proposedMembershipStatus!==(source.chunks.length===1?'EXACT_SINGLE_MEMBER':'EXACT_MULTI_MEMBER') ||
        !isDeepStrictEqual(m.span,{startByte:c.startByte,endByte:c.endByte,sha256:c.sourceSpanSha256}))
      throw Error('MEMBERSHIP_BINDING');
    count++;
  }
}
console.log(JSON.stringify({verifiedPackets:8,verifiedProposedMemberships:count,executionEligible:0,liveDatabaseRechecked:false}));
