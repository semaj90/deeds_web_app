import { createHash } from 'node:crypto';
import { REPO_ROOT } from '../connection-config.mjs';
import { readContainedSourceBytesV1 } from './eg2-write-authority-guard-v1.mjs';
import { comparePacketMembersV1, indexFrozenMembershipsV1, verifyRebindChunkV1 } from './packet-workspace-rebind-proposal-v1.mjs';

const sha = data => createHash('sha256').update(data).digest('hex');
const files = ['docs/reports/pkt-lineage-current-single-chunk-frozen-proposal-v1.json',
  '.tmp/atlas/pkt-lineage-current-multi-chunk-frozen-proposal-v1.json'];
const tally = values => Object.fromEntries([...Map.groupBy(values,v => v)].map(([key,rows]) => [key,rows.length]));

// Independently enumerate all file chunks, all packet members and all reverse links in one PG snapshot.
export async function readWholePacketLineageV1(client, candidates, workspaceRevision) {
  const bySource = Map.groupBy(candidates, row => row.sourceRef);
  const paths = [...bySource.keys()].sort();
  if (!paths.length || paths.length > 64 || candidates.length > 1000 ||
      candidates.some(c => c.targetWorkspace !== workspaceRevision || c.sourceVerified !== true ||
        c.bindingVerified !== true || c.disposition !== 'BIND')) throw Error('PACKET_SCOPE_INVALID');
  const query = async (sql, args) => {
    const result = await client.query(sql + ' LIMIT 2049', args);
    if (result.rows.length > 2048) throw Error('PACKET_READBACK_LIMIT');
    return result.rows;
  };
  const [identity] = await query(`select current_database() as database,current_user as role,
    current_setting('server_version_num') as version,current_setting('transaction_read_only') as read_only,
    current_setting('transaction_isolation') as isolation,pg_current_snapshot()::text as snapshot`,[]);
  if (identity.database !== 'legal_ai_db' || !identity.version.startsWith('18') ||
      identity.read_only !== 'on' || identity.isolation !== 'repeatable read') throw Error('PG_PROFILE_MISMATCH');
  const chunks = await query(`select id::text,chunk_id,source_ref,relative_path,content,content_hash,file_content_hash,
      source_revision,workspace_revision,lineage_binding_checksum,lineage_producer_revision,representation_revision
    from public.codebase_chunk_index where relative_path=any($1) or source_ref=any($1) order by id`,[paths]);
  const packets = await query(`select packet_key,source_ref,source_revision,workspace_revision_key,
      lineage_binding_checksum,lineage_producer_revision from public.atlas_packets
    where source_ref=any($1) order by packet_key`,[paths]);
  const links = await query(`select packet_key as "packetKey",canonical_chunk_id as "canonicalChunkId",
    chunk_row_id::text as "chunkRowId",source_ref as "sourceRef",source_namespace as "sourceNamespace",
    source_revision as "sourceRevision",membership_status as "membershipStatus",revision_status as "revisionStatus",
    chunk_ordinal as "chunkOrdinal",lineage_producer_revision as "lineageProducerRevision",evidence_refs as "evidenceRefs"
    from public.atlas_packet_chunk_lineage where packet_key=any($1) or chunk_row_id=any($2::uuid[])
      or source_ref=any($3) or canonical_chunk_id=any($4) order by packet_key,chunk_row_id`,
    [packets.map(p=>p.packet_key),candidates.map(c=>c.id),paths,candidates.map(c=>c.chunkId)]);
  const bindings = await query(`select canonical_source_ref,source_revision,workspace_revision,content_digest,byte_length,
      producer_revision,binding_checksum,count(*) over(partition by lower(canonical_source_ref),lower(content_digest))::int path_count
    from public.atlas_workspace_source_bindings where repo_id='deeds-web-app' and workspace_revision=$1
      and lower(canonical_source_ref)=any($2)`,[workspaceRevision,paths.map(p=>p.toLowerCase())]);
  const graph = await query(`select source_ref,code_source_revision,content_hash,byte_length,execution_id
    from public.graphify_execution_file_membership_v2 where repository_id='repo:root'
      and workspace_revision=$1 and source_ref=any($2) order by source_ref,execution_id`,[workspaceRevision,paths]);
  const archives = files.map(path => {
    const bytes = readContainedSourceBytesV1(REPO_ROOT,path);
    const document = JSON.parse(bytes);
    return {path,sha256:sha(bytes),workspaceRevision:document.workspaceRevision,
      rows:document.proposedMembershipRowCount,index:indexFrozenMembershipsV1(document)};
  });
  const reviews = [];
  for (const sourceRef of paths) {
    const expected = bySource.get(sourceRef);
    const sourceBytes = readContainedSourceBytesV1(REPO_ROOT,sourceRef);
    const fileChunks = chunks.filter(c=>c.relative_path===sourceRef || c.source_ref===sourceRef);
    const matches = packets.filter(p=>p.source_ref===sourceRef);
    const targets = bindings.filter(b=>b.canonical_source_ref===sourceRef);
    if (fileChunks.length !== expected.length || targets.length !== 1 ||
        new Set(fileChunks.map(c=>c.chunk_id)).size !== fileChunks.length ||
        new Set(expected.map(c=>c.id)).size !== expected.length) throw Error('WHOLE_FILE_SCOPE_DRIFT:'+sourceRef);
    const packet = matches.length===1 ? matches[0] : null;
    const key = packet?.packet_key;
    const members = links.filter(l=>l.sourceRef===sourceRef || (key && l.packetKey===key) ||
      expected.some(c=>l.chunkRowId===c.id || l.canonicalChunkId===c.chunkId));
    const verified = expected.map(e=>{
      const chunk = fileChunks.find(c=>c.id===e.id);
      if (!chunk) throw Error('CHUNK_MISSING:'+e.id);
      return verifyRebindChunkV1(e,chunk,sourceBytes,targets[0],
        members.filter(l=>l.chunkRowId===e.id && l.revisionStatus==='PROVEN').map(l=>l.sourceRevision));
    });
    const multi = expected.length>1;
    const archive = archives[Number(multi)];
    const revision = expected[0].sourceRevision;
    const exact = !!key && packet.source_revision===revision && !!packet.lineage_producer_revision &&
      !!packet.lineage_binding_checksum && members.length===expected.length &&
      new Set(members.map(m=>m.sourceNamespace)).size===1 &&
      fileChunks.every(c=>c.workspace_revision===packet.workspace_revision_key &&
        c.lineage_binding_checksum===packet.lineage_binding_checksum &&
        members.some(l=>l.chunkRowId===c.id && l.canonicalChunkId===c.chunk_id && l.packetKey===key &&
          l.sourceRef===sourceRef && l.sourceRevision===revision && l.revisionStatus==='PROVEN' &&
          l.membershipStatus===(multi?'EXACT_MULTI_MEMBER':'EXACT_SINGLE_MEMBER') &&
          !!l.lineageProducerRevision && !!l.sourceNamespace && l.evidenceRefs?.length===1 &&
          l.evidenceRefs[0]===archive.path));
    const frozen = exact && packet.workspace_revision_key===archive.workspaceRevision &&
      comparePacketMembersV1(archive.index.get(key),members);
    const graphMatches = graph.filter(g=>g.source_ref===sourceRef && g.code_source_revision===revision &&
      g.content_hash?.replace(/^sha256:/,'')===revision.slice(7) && Number(g.byte_length)===sourceBytes.length);
    const issues = [];
    if (!matches.length) issues.push('NO_PACKET_FOR_SOURCE');
    else if (matches.length>1) issues.push('AMBIGUOUS_PACKET');
    if (!exact) issues.push('MEMBERSHIP_INCOMPLETE_OR_CONFLICTING');
    else if (!frozen) issues.push('FROZEN_EVIDENCE_MISMATCH');
    if (packet && packet.workspace_revision_key!==workspaceRevision) issues.push('STALE_PACKET_WORKSPACE');
    if (!graphMatches.length) issues.push('TARGET_GRAPH_MEMBERSHIP_MISSING');
    if (verified.some(v=>v.chunkProducerMissing)) issues.push('CHUNK_PRODUCER_MISSING');
    reviews.push({sourceRef,sourceRevision:revision,packetKey:key??null,packetWorkspace:packet?.workspace_revision_key??null,
      packetBinding:packet?.lineage_binding_checksum??null,targetBinding:targets[0].binding_checksum,
      liveMembershipExact:exact,frozenEvidenceExact:frozen,graphExecutionIds:graphMatches.map(g=>g.execution_id),
      issues,members:verified,writeAuthorized:false});
  }
  const all = reviews.flatMap(r=>r.members);
  const counts = {sources:paths.length,chunks:all.length,packets:packets.length,links:links.length,
    multiPackets:reviews.filter(r=>r.packetKey && r.members.length>1).length,
    exactLiveMembers:reviews.filter(r=>r.liveMembershipExact).reduce((n,r)=>n+r.members.length,0),
    frozenMatches:reviews.filter(r=>r.frozenEvidenceExact).reduce((n,r)=>n+r.members.length,0),
    graphRows:graph.length,sourceIssues:tally(reviews.flatMap(r=>r.issues)),
    mirrorPolicy:tally(all.map(v=>v.mirrorPolicy)),spanRecipes:tally(all.map(v=>v.recipe))};
  return {identity,counts,archives:archives.map(({index,...info})=>info),reviews,
    reviewSha256:sha(JSON.stringify(reviews)),canonicalAuthority:false,writeAuthorized:false};
}
