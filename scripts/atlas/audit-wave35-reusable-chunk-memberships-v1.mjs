import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';
const sha=b=>'sha256:'+createHash('sha256').update(b).digest('hex');
const bytes=readFileSync('.tmp/review/wave35-historical-chunk-reuse-v2.json');
const plan=JSON.parse(bytes);
const chunks=plan.results.flatMap(r=>r.chunks.map(c=>({...c,sourceRef:r.sourceRef,sourceRevision:r.sourceRevision})));
if (chunks.length>64 || plan.casEligible!==false || plan.writesPerformed!==false) throw Error('SCOPE');
const db=new pg.Client({connectionString:resolveDatabaseUrl(loadRepoEnv()),connectionTimeoutMillis:5000});
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await db.query("SET LOCAL statement_timeout = '15s'");
  const state=(await db.query("SELECT current_database() db,current_setting('transaction_read_only') ro")).rows[0];
  if(state.db!=='legal_ai_db'||state.ro!=='on') throw Error('READ_ONLY_REQUIRED');
  const results=[];
  for(const c of chunks) {
    const rows=(await db.query(`SELECT c.id::text,c.chunk_id,c.source_ref,c.source_revision,c.workspace_revision,
      c.lineage_binding_checksum,c.lineage_producer_revision,c.representation_revision,
      l.packet_key,l.canonical_chunk_id,l.source_ref AS member_source_ref,l.source_revision AS member_revision,
      l.membership_status,l.revision_status,l.lineage_producer_revision AS member_producer,
      p.source_ref AS packet_source_ref,p.source_revision AS packet_revision,
      p.workspace_revision_key,p.lineage_binding_checksum AS packet_checksum
      FROM public.codebase_chunk_index c
      LEFT JOIN public.atlas_packet_chunk_lineage l ON l.chunk_row_id=c.id
      LEFT JOIN public.atlas_packets p ON p.packet_key=l.packet_key
      WHERE c.id=$1 LIMIT 129`,[c.chunkRowId])).rows;
    if(!rows.length || rows.length>128) throw Error('CHUNK_MEMBERSHIP_BOUND');
    const exact=rows.filter(r=>r.chunk_id===c.canonicalChunkId && r.source_ref===c.sourceRef &&
      r.source_revision===c.sourceRevision && r.workspace_revision===c.workspaceRevision &&
      r.canonical_chunk_id===r.chunk_id && r.member_source_ref===r.source_ref &&
      r.member_revision===r.source_revision && r.revision_status==='PROVEN' &&
      ['EXACT_SINGLE_MEMBER','EXACT_MULTI_MEMBER'].includes(r.membership_status) && !!r.member_producer &&
      r.packet_source_ref===r.source_ref && r.packet_revision===r.source_revision &&
      r.workspace_revision_key===r.workspace_revision && !!r.lineage_binding_checksum &&
      r.packet_checksum===r.lineage_binding_checksum);
    const bindings=(await db.query(`SELECT binding_checksum,producer_revision,content_digest,byte_length
      FROM public.atlas_workspace_source_bindings WHERE repo_id=$1 AND canonical_source_ref=$2
      AND source_revision=$3 AND workspace_revision=$4 LIMIT 129`,
      ['deeds-web-app',c.sourceRef,c.sourceRevision,c.workspaceRevision])).rows;
    if(bindings.length>128) throw Error('BINDING_BOUND');
    const bound=exact.filter(r=>bindings.length===1 && bindings[0].binding_checksum===r.lineage_binding_checksum
      && !!bindings[0].producer_revision && !!r.lineage_producer_revision);
    results.push({chunkRowId:c.chunkRowId,canonicalChunkId:c.canonicalChunkId,sourceRef:c.sourceRef,
      historicalWorkspace:c.workspaceRevision,membershipRows:rows.filter(r=>r.packet_key).length,
      exactPacketMemberships:exact.length,sourceBoundMemberships:bound.length,
      bindingDiagnostics:{count:bindings.length,checksumMatches:exact.filter(r=>
        bindings.length===1 && bindings[0].binding_checksum===r.lineage_binding_checksum).length,
        chunkProducerPresent:exact.filter(r=>!!r.lineage_producer_revision).length,
        bindingProducerPresent:bindings.filter(b=>!!b.producer_revision).length},
      historicalPacketKeys:exact.map(r=>r.packet_key).filter(Boolean),
      packetKeys:bound.map(r=>r.packet_key),targetWorkspaceAdmitted:false});
  }
  await db.query('ROLLBACK');
  const report={schema:'atlas.wave35.reusable-chunk-memberships.v1',planSha256:sha(bytes),
    targetWorkspace:plan.targetWorkspace,results,canonicalAuthority:false,productionAdmission:false,
    writesPerformed:false,casEligible:false};
  writeFileSync('.tmp/review/wave35-reusable-chunk-memberships-v3.json',JSON.stringify(report,null,2)+'\n',{flag:'wx'});
  console.log(JSON.stringify({chunks:results.length,exactMemberships:results.reduce((n,r)=>n+r.exactPacketMemberships,0),
    boundMemberships:results.reduce((n,r)=>n+r.sourceBoundMemberships,0),targetAdmitted:0}));
} finally {try {await db.query('ROLLBACK');} finally {await db.end();}}
