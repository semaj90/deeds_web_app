import { createHash } from 'node:crypto';
const sha=b=>'sha256:'+createHash('sha256').update(b).digest('hex');
const digest=/^sha256:[0-9a-f]{64}$/;
/** Builds a review payload only. No database connection or write capability. */
export function buildPacketRebindReviewV1({packet,members,binding,sourceBytes,authority}) {
  if(!authority?.valid || authority.scope!=='CANONICAL_SOURCE_BINDING_WRITE' ||
    !digest.test(authority.workspaceRevision??'')) throw Error('SOURCE_AUTHORITY_REQUIRED');
  const revision=sha(sourceBytes),target=authority.workspaceRevision;
  if(!packet?.packet_key || !packet.source_ref || packet.source_revision!==revision ||
    !digest.test(packet.workspace_revision_key??'') || packet.workspace_revision_key===target ||
    !packet.lineage_binding_checksum || !packet.lineage_producer_revision) throw Error('PACKET_IDENTITY');
  if(!binding || binding.canonical_source_ref!==packet.source_ref || binding.source_revision!==revision ||
    binding.workspace_revision!==target || binding.content_digest?.replace(/^sha256:/,'')!==revision.slice(7) ||
    Number(binding.byte_length)!==sourceBytes.length || !binding.producer_revision ||
    binding.binding_checksum!==sha(['deeds-web-app',target,packet.source_ref,revision,revision.slice(7),
      sourceBytes.length,binding.producer_revision].join(':')).slice(7)) throw Error('TARGET_BINDING');
  if(!Array.isArray(members)||!members.length||members.length>128 ||
    new Set(members.map(m=>m.chunk_row_id)).size!==members.length ||
    new Set(members.map(m=>m.canonical_chunk_id)).size!==members.length) throw Error('MEMBER_SET');
  const rows=members.map(m=>{
    const ord=m.chunk_id?.split(':').at(-1);
    if(!m.chunk_row_id || m.canonical_chunk_id!==m.chunk_id || m.source_ref!==packet.source_ref ||
      m.chunk_source_ref!==packet.source_ref || m.relative_path!==packet.source_ref ||
      m.source_revision!==revision || m.chunk_source_revision!==revision ||
      m.workspace_revision!==packet.workspace_revision_key || m.lineage_binding_checksum!==packet.lineage_binding_checksum ||
      m.revision_status!=='PROVEN' || m.membership_status!==(members.length===1?'EXACT_SINGLE_MEMBER':'EXACT_MULTI_MEMBER') ||
      !m.member_producer || !m.source_namespace || m.chunk_id!=='fullrepo:'+packet.source_ref+':'+ord ||
      !/^(0|[1-9]\d*)$/.test(ord??'') || m.content_hash!==sha(packet.source_ref+':'+ord+':'+m.content).slice(7) ||
      m.file_content_hash!==revision.slice(7)) throw Error('MEMBER_IDENTITY');
    const span=Buffer.from(m.content);
    const text=sourceBytes.toString('utf8');
    const normalized=Buffer.from(text.replaceAll('\r\n','\n'));
    if(sourceBytes.indexOf(span)<0 && normalized.indexOf(span)<0) throw Error('MEMBER_SOURCE_BYTES');
    return {chunkRowId:m.chunk_row_id,canonicalChunkId:m.canonical_chunk_id,
      expected:{workspaceRevision:m.workspace_revision,sourceRevision:m.chunk_source_revision,
        bindingChecksum:m.lineage_binding_checksum,producerRevision:m.chunk_producer??null,
        contentHash:m.content_hash,representationRevision:m.representation_revision??null},
      membership:{status:m.membership_status,revisionStatus:m.revision_status,namespace:m.source_namespace,
        producer:m.member_producer}};
  }).sort((a,b)=>a.chunkRowId.localeCompare(b.chunkRowId));
  const payload={schema:'atlas.wave35.packet-rebind-review.v1',packetKey:packet.packet_key,
    sourceRef:packet.source_ref,sourceRevision:revision,
    expected:{workspaceRevision:packet.workspace_revision_key,bindingChecksum:packet.lineage_binding_checksum,
      producerRevision:packet.lineage_producer_revision,legacyContentHash:packet.content_hash},
    target:{workspaceRevision:target,bindingChecksum:binding.binding_checksum,bindingProducerRevision:binding.producer_revision},
    members:rows,requiredApproval:'WHOLE_PACKET_REBIND_AND_OUTBOX',executionAllowed:false,
    canonicalAuthority:false,productionAdmission:false,writesPerformed:false};
  return {...payload,reviewChecksum:sha(JSON.stringify(payload))};
}
