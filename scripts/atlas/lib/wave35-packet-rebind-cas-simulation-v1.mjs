import { createHash } from 'node:crypto';
const sha=b=>'sha256:'+createHash('sha256').update(b).digest('hex');
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);

/**
 * Pure transaction rehearsal over a supplied snapshot. No database or network
 * access. The returned outbox item is a draft and cannot authorize execution.
 */
export function simulatePacketRebindCasV1(review, snapshot, { failBeforeOutbox = false } = {}) {
  const {reviewChecksum,...body}=review??{};
  if (!reviewChecksum || sha(JSON.stringify(body))!==reviewChecksum ||
    review.executionAllowed!==false || review.canonicalAuthority!==false ||
    review.productionAdmission!==false || review.writesPerformed!==false ||
    review.requiredApproval!=='WHOLE_PACKET_REBIND_AND_OUTBOX') throw Error('REVIEW_INVALID');
  if (!snapshot || snapshot.packetKey!==review.packetKey || snapshot.sourceRef!==review.sourceRef ||
    snapshot.sourceRevision!==review.sourceRevision || !same(snapshot.expected,review.expected))
    throw Error('PACKET_CAS_CONFLICT');
  if (!same(snapshot.target,review.target)) throw Error('TARGET_BINDING_CHANGED');
  if (!Array.isArray(snapshot.members) || !Array.isArray(review.members) ||
    !review.members.length || snapshot.members.length!==review.members.length ||
    new Set(snapshot.members.map(m=>m.chunkRowId)).size!==snapshot.members.length ||
    new Set(review.members.map(m=>m.chunkRowId)).size!==review.members.length ||
    new Set(review.members.map(m=>m.canonicalChunkId)).size!==review.members.length)
    throw Error('MEMBER_SET_CONFLICT');
  const byId=new Map(snapshot.members.map(m=>[m.chunkRowId,m]));
  const nextMembers=review.members.map(m=>{
    const current=byId.get(m.chunkRowId);
    if (!current || current.canonicalChunkId!==m.canonicalChunkId ||
      !same(current.expected,m.expected) || !same(current.membership,m.membership))
      throw Error('MEMBER_CAS_CONFLICT');
    return {chunkRowId:m.chunkRowId,canonicalChunkId:m.canonicalChunkId,
      expected:{...m.expected,workspaceRevision:review.target.workspaceRevision,
        bindingChecksum:review.target.bindingChecksum,producerRevision:null},
      membership:{...m.membership}};
  });
  const next={packetKey:review.packetKey,sourceRef:review.sourceRef,sourceRevision:review.sourceRevision,
    expected:{workspaceRevision:review.target.workspaceRevision,bindingChecksum:review.target.bindingChecksum,
      producerRevision:null,legacyContentHash:review.expected.legacyContentHash},
    members:nextMembers};
  // A failed staged transaction exposes neither a new snapshot nor an outbox draft.
  if (failBeforeOutbox) throw Error('SIMULATED_TRANSACTION_ABORT');
  const outboxDraft={schema:'atlas.wave35.packet-rebind-outbox-draft.v1',packetKey:review.packetKey,
    reviewChecksum,workspaceRevision:review.target.workspaceRevision,sourceRevision:review.sourceRevision,
    canonicalChunkIds:nextMembers.map(m=>m.canonicalChunkId).sort(),
    requiredProducerRevision:'UNRESOLVED',executionAllowed:false};
  return {next,outboxDraft:{...outboxDraft,checksum:sha(JSON.stringify(outboxDraft))},
    writesPerformed:false,executionAllowed:false};
}
