import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

const sha = b => createHash('sha256').update(b).digest('hex');
const read = path => readFileSync(`.tmp/review/${path}`);
const identityBytes = read('wave48-chunk-identity-proposal-v1.json');
const reviewBytes = read('wave48-rebuild-cas-review-v1.json');
const namespaceBytes = read('wave48-execution-namespace-audit-v2.json');
const namespaces = JSON.parse(namespaceBytes);
const identities = JSON.parse(identityBytes), review = JSON.parse(reviewBytes);
if (identities.schema !== 'atlas.wave48.chunk-identity-proposal.v1' || identities.mode !== 'PROPOSAL_ONLY' ||
    identities.planSha256 !== review.planSha256 || identities.packetSetSha256 !== sha(JSON.stringify(identities.packets)) ||
    review.proposalSha256 !== sha(JSON.stringify(review.proposals)) || identities.packets.length !== 8 ||
    review.proposals.length !== 8 || identities.canonicalWrites !== false || review.writesPerformed !== false ||
    namespaces.schema !== 'atlas.wave48.execution-namespace-audit.v2' || namespaces.planSha256 !== identities.planSha256 ||
    namespaces.results.length !== 8 || namespaces.canonicalWrites !== false)
  throw Error('INPUT_BINDING');
const packets = identities.packets.map(packet => {
  const old = review.proposals.find(p=>p.packetKey===packet.packetKey);
  const namespace = namespaces.results.find(p=>p.packetKey===packet.packetKey);
  if (!old || old.executionEligible !== false || old.expectedOld.sourceRef !== packet.sourceRef ||
      old.expectedOld.sourceRevision !== packet.sourceRevision || old.expectedOld.workspaceRevision !== packet.historicalWorkspace ||
      packet.sourceNamespace !== null || !packet.chunks.length || !namespace?.namespaceEvidenceComplete ||
      namespace.sourceRef !== packet.sourceRef || namespace.trustedWorkspaceAdmission !== false ||
      !/^workspace:[0-9a-f-]{36}$/.test(namespace.namespaceCandidate ?? '')) throw Error('PACKET_BINDING');
  return {packetKey:packet.packetKey,expectedOld:old.expectedOld,preserveFields:['content_hash','packet_key','source_ref',
    'source_revision','workspace_revision_key'], intendedMemberships:packet.chunks.map(c=>({
      canonicalChunkId:c.canonicalChunkId,chunkRowId:null,proposedQdrantId:c.proposedQdrantId,
      sourceRef:packet.sourceRef,sourceRevision:packet.sourceRevision,sourceNamespace:null,
      historicalNamespaceCandidate:namespace.namespaceCandidate,
      proposedMembershipStatus:packet.chunks.length===1?'EXACT_SINGLE_MEMBER':'EXACT_MULTI_MEMBER',
      proposedOrdinal:c.ordinal,span:{startByte:c.startByte,endByte:c.endByte,sha256:c.sourceSpanSha256},
      proposedContentHash:c.proposedContentHash,revisionStatus:null,lineageProducerRevision:null
    })),executionEligible:false,requiredGates:old.requires};
});
const payload = {schema:'atlas.wave48.lineage-cas-payload.v2',mode:'PROPOSAL_ONLY',
  planSha256:identities.planSha256,identityReportSha256:sha(identityBytes),preimageReviewSha256:sha(reviewBytes),
  historicalNamespaceEvidenceSha256:sha(namespaceBytes),
  packets,packetSetSha256:sha(JSON.stringify(packets)),canonicalWrites:false,canonicalAuthority:false,
  productionAdmission:false,trainingEligible:false};
writeFileSync('.tmp/review/wave48-lineage-cas-payload-v2.json',JSON.stringify(payload,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({conditionalPackets:packets.length,proposedMemberships:packets.reduce((n,p)=>n+p.intendedMemberships.length,0),executionEligible:0}));
