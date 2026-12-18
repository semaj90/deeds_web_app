import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { loadRepoEnv } from './connection-config.mjs';
import { resolveBoundedPacketSourceRevisionV1 } from './lib/packet-source-revision-admission-v1.mjs';
import { classifyPacketWorkspaceRebindV1, verifyPacketReviewScopeV1 } from './lib/packet-workspace-rebind-proposal-v1.mjs';
import { readWholePacketLineageV1 } from './lib/whole-packet-lineage-readback-v1.mjs';

const [input,output,cohort='.tmp/review/svelte-source-test-cohort-v1.json']=process.argv.slice(2);
if(!input || !/^\.tmp\/review\/[\w.-]+\.json$/.test(output??'')) throw Error('USAGE_INPUT_NEW_SCRATCH_OUTPUT');
const env=loadRepoEnv(process.env);
for(const [key,value] of Object.entries(env)) if(typeof value==='string') process.env[key]=value;
process.env.PGOPTIONS='-c default_transaction_read_only=on';
const bytes=readFileSync(input);
const plan=JSON.parse(bytes.toString('utf8'));
if(plan.schema!=='atlas.svelte-chunk-recovery-plan.v1' || plan.writesPerformed!==false) throw Error('PLAN_INVALID');
verifyPacketReviewScopeV1(plan,readFileSync(cohort));
const candidates=plan.results.filter((r:any)=>r.disposition==='BIND' && r.sourceVerified && r.bindingVerified)
  .sort((a:any,b:any)=>a.id.localeCompare(b.id));
if(candidates.length>1000 || new Set(candidates.map((r:any)=>r.id)).size!==candidates.length) throw Error('SCOPE_INVALID');
// Import the same read-only authority used by the retrieval feature evidence path.
const {readRetrievedChunkLineageV1}=await import('../../sveltekit-frontend/src/lib/server/atlas/identity/retrieved-chunk-lineage-reader-v1.js');
const {closeConnections,pool}=await import('../../sveltekit-frontend/src/lib/server/db/client.js');
try {
  const rows=[];
  for(let i=0;i<candidates.length;i+=128) {
    rows.push(...await readRetrievedChunkLineageV1(candidates.slice(i,i+128).map((r:any)=>({chunkRowId:r.id,sourceRef:r.sourceRef,
      sourceRevision:r.sourceRevision,workspaceRevision:plan.workspaceRevision})), 'deeds-web-app'));
  }
  const counts:Record<string,number>={};
  for(const row of rows) counts[row.status]=(counts[row.status]??0)+1;
  // Historical readback is diagnostic only and cannot authorize the requested workspace.
  const historical=[];
  const workspaces=new Map<string,any[]>();
  for(const r of candidates) {
    if(!/^sha256:[a-f0-9]{64}$/.test(r.storedWorkspace??'')) continue;
    const group=workspaces.get(r.storedWorkspace)??[];group.push(r);workspaces.set(r.storedWorkspace,group);
  }
  for(const [workspace,group] of workspaces) for(let i=0;i<group.length;i+=128) {
    historical.push(...await readRetrievedChunkLineageV1(group.slice(i,i+128).map((r:any)=>({
      chunkRowId:r.id,sourceRef:r.sourceRef,sourceRevision:r.sourceRevision,workspaceRevision:workspace
    })), 'deeds-web-app'));
  }
  const historicalCounts:Record<string,number>={};
  for(const row of historical) historicalCounts[row.status]=(historicalCounts[row.status]??0)+1;
  const client=await pool.connect();
  let diagnostics,wholePackets;
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    wholePackets=await readWholePacketLineageV1(client,candidates,plan.workspaceRevision);
    diagnostics=(await client.query(`
      SELECT c.id::text id, l.packet_key::text packet_key, l.membership_status,
        l.lineage_producer_revision, p.lineage_binding_checksum packet_checksum,
        raw.workspace_revision_key packet_workspace, raw.source_revision packet_source_revision,
        raw.lineage_binding_checksum raw_packet_checksum,
        oldb.binding_checksum historical_source_checksum,
        b.binding_checksum source_checksum, b.content_digest,
        b.source_revision bound_source_revision, b.workspace_revision bound_workspace,
        b.byte_length source_byte_length, b.producer_revision source_producer,
        coalesce(m.total_members,0)::int packet_member_count,
        coalesce(m.proven_members,0)::int packet_proven_member_count,
        c.file_content_hash, c.source_revision, c.workspace_revision
      FROM public.codebase_chunk_index c
      LEFT JOIN public.atlas_packet_chunk_lineage l ON l.chunk_row_id=c.id
        AND l.canonical_chunk_id=c.chunk_id AND l.source_ref=c.source_ref
        AND l.source_revision=c.source_revision AND l.revision_status='PROVEN'
      LEFT JOIN public.atlas_packets p ON p.packet_key=l.packet_key AND p.source_ref=c.source_ref
        AND p.source_revision=c.source_revision AND p.workspace_revision_key=$2
      LEFT JOIN public.atlas_packets raw ON raw.packet_key=l.packet_key
      LEFT JOIN public.atlas_workspace_source_bindings b ON b.repo_id=$3
        AND b.canonical_source_ref=c.source_ref AND b.source_revision=c.source_revision
        AND b.workspace_revision=$2
      LEFT JOIN public.atlas_workspace_source_bindings oldb ON oldb.repo_id=$3
        AND oldb.canonical_source_ref=c.source_ref AND oldb.source_revision=c.source_revision
        AND oldb.workspace_revision=raw.workspace_revision_key
      LEFT JOIN LATERAL (
        SELECT count(*) total_members, count(*) FILTER (WHERE revision_status='PROVEN') proven_members
        FROM public.atlas_packet_chunk_lineage members WHERE members.packet_key=raw.packet_key
      ) m ON true
      WHERE c.id=ANY($1::uuid[]) ORDER BY c.id
    `,[candidates.map((r:any)=>r.id),plan.workspaceRevision,'deeds-web-app'])).rows;
    if(diagnostics.length!==candidates.length || diagnostics.some((d,i)=>d.id!==candidates[i].id))
      throw Error('LINEAGE_DIAGNOSTIC_CARDINALITY_DRIFT');
  } finally {try {await client.query('ROLLBACK');} finally {client.release();}}
  const reasons:Record<string,number>={};
  const proposals=[];
  const packetByChunk=new Map(wholePackets.reviews.flatMap(review =>
    review.members.map(member=>[member.chunkRowId,review] as const)));
  for(const d of diagnostics) {
    const flags=[...(!d.packet_key?['PROVEN_MEMBERSHIP_MISSING']:[]),
      ...(!d.packet_checksum?['CURRENT_PACKET_BINDING_UNAVAILABLE']:[]),
      ...(d.packet_key && !d.packet_workspace?['PACKET_WORKSPACE_UNSET']:[]),
      ...(d.packet_workspace && d.packet_workspace!==plan.workspaceRevision?['PACKET_WORKSPACE_STALE']:[]),
      ...(d.raw_packet_checksum && d.raw_packet_checksum===d.historical_source_checksum?['HISTORICAL_PACKET_BINDING_MATCHES']:[]),
      ...(d.packet_key && d.packet_source_revision!==d.source_revision?['PACKET_SOURCE_REVISION_MISMATCH']:[]),
      ...(!d.source_checksum?['SOURCE_BINDING_MISSING']:[]),
      ...(d.packet_checksum && d.source_checksum && d.packet_checksum!==d.source_checksum?['PACKET_SOURCE_CHECKSUM_DIFFERENT']:[]),
      ...(!d.lineage_producer_revision?['LINEAGE_PRODUCER_MISSING']:[]),
      ...(d.file_content_hash!==d.source_revision?.replace(/^sha256:/,'')?['FILE_DIGEST_MISMATCH']:[])];
    for(const f of flags) reasons[f]=(reasons[f]??0)+1;
    let sourceResolution='UNRESOLVED';
    try {
      const candidate=candidates.find((r:any)=>r.id===d.id);
      const expected=createHash('sha256').update(`deeds-web-app:${plan.workspaceRevision}:${candidate?.sourceRef}:${d.bound_source_revision}:${String(d.content_digest??'').replace(/^sha256:/,'')}:${d.source_byte_length}:${d.source_producer}`).digest('hex');
      if(!d.source_producer || d.source_checksum!==expected) throw Error('SOURCE_BINDING_CHECKSUM');
      resolveBoundedPacketSourceRevisionV1({sourceRef:candidates.find((r:any)=>r.id===d.id)?.sourceRef,
        workspaceRevision:plan.workspaceRevision,rows:[{sourceRef:candidates.find((r:any)=>r.id===d.id)?.sourceRef,
          sourceRevision:d.bound_source_revision,workspaceRevision:d.bound_workspace,
          contentDigest:d.content_digest,bindingChecksum:d.source_checksum}]});
      sourceResolution='CURRENT_SOURCE_BINDING_VERIFIED';
    } catch {}
    const disposition=classifyPacketWorkspaceRebindV1({packetKey:d.packet_key,historicalWorkspace:d.packet_workspace,
      targetWorkspace:plan.workspaceRevision,historicalPacketChecksum:d.raw_packet_checksum,
      historicalSourceChecksum:d.historical_source_checksum,currentSourceVerified:sourceResolution==='CURRENT_SOURCE_BINDING_VERIFIED',
      currentSourceChecksum:d.source_checksum,historicalMembershipQualified:historical.some((r:any)=>
        r.chunkRowId===d.id && r.status==='CHUNK_REVISION_QUALIFIED' && r.packetKey===d.packet_key)});
    const review=packetByChunk.get(d.id);
    if(!review || review.targetBinding!==d.source_checksum) throw Error('PACKET_READBACK_TARGET_MISMATCH');
    proposals.push({chunkRowId:d.id,packetKey:d.packet_key,sourceResolution,disposition,
      currentSourceBindingChecksum:d.source_checksum,priorPacketWorkspace:d.packet_workspace,
      priorPacketBinding:d.raw_packet_checksum,chunkWorkspaceMirror:d.workspace_revision,
      packetMemberCount:d.packet_member_count,packetProvenMemberCount:d.packet_proven_member_count,
      requiresWholePacketReview:d.packet_member_count>1,
      // The mirror writer cannot replace a populated historical workspace. Keep targets diagnostic only.
      packetReviewIssues:review.issues,proposedPacketWorkspace:null,proposedPacketBinding:null,
      writeAuthorized:false});
  }
  const report={schema:'atlas.svelte-retrieved-lineage-audit.v1',planSha256:createHash('sha256').update(bytes).digest('hex'),
    workspaceRevision:plan.workspaceRevision,ordinalMapSha256:plan.ordinalMapSha256,cohortSha256:plan.cohortSha256,counts,reasons,
    diagnostics,rows,proposals,historicalCounts,wholePackets,
    canonicalAuthority:false,writesPerformed:false,productionAdmission:false};
  writeFileSync(output,JSON.stringify(report,null,2),{flag:'wx'});
  const dispositions:Record<string,number>={};
  for(const p of proposals) dispositions[p.disposition]=(dispositions[p.disposition]??0)+1;
  console.log(JSON.stringify({counts,historicalCounts,reasons,dispositions,wholePackets:wholePackets.counts,
    output,writesPerformed:false}));
} finally {await closeConnections();}
