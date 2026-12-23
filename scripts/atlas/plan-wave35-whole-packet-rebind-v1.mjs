import { readFileSync,writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import pg from 'pg';
import { REPO_ROOT,loadRepoEnv,resolveDatabaseUrl } from './connection-config.mjs';
import { readContainedSourceBytesV1 } from './lib/eg2-write-authority-guard-v1.mjs';
import { verifyRebindChunkV1 } from './lib/packet-workspace-rebind-proposal-v1.mjs';
const sha=b=>'sha256:'+createHash('sha256').update(b).digest('hex');
const planBytes=readFileSync('.tmp/review/wave35-historical-chunk-reuse-v2.json');
const plan=JSON.parse(planBytes), linkBytes=readFileSync('.tmp/review/wave35-reusable-chunk-memberships-v3.json');
const links=JSON.parse(linkBytes);
if(links.planSha256!==sha(planBytes)||plan.results.length!==8) throw Error('PLAN_BINDING');
const keys=[...new Set(links.results.flatMap(r=>r.historicalPacketKeys))].sort();
if(!keys.length||keys.length>64) throw Error('PACKET_BOUND');
const db=new pg.Client({connectionString:resolveDatabaseUrl(loadRepoEnv()),connectionTimeoutMillis:5000});
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await db.query("SET LOCAL statement_timeout = '15s'");
  const state=(await db.query("SELECT current_database() db,current_setting('transaction_read_only') ro")).rows[0];
  if(state.db!=='legal_ai_db'||state.ro!=='on') throw Error('READ_ONLY_REQUIRED');
  const results=[];
  for(const key of keys) {
    const packets=(await db.query(`SELECT packet_key,source_ref,source_revision,workspace_revision_key,
      lineage_binding_checksum,lineage_producer_revision,content_hash FROM public.atlas_packets
      WHERE packet_key=$1`,[key])).rows;
    const p=packets[0];
    if(packets.length!==1 || !p.source_ref || !p.source_revision || !p.workspace_revision_key) throw Error('PACKET_IDENTITY');
    const members=(await db.query(`SELECT canonical_chunk_id,chunk_row_id::text,source_ref,source_revision,
      source_namespace,membership_status,revision_status,lineage_producer_revision
      FROM public.atlas_packet_chunk_lineage WHERE packet_key=$1 ORDER BY canonical_chunk_id LIMIT 129`,[key])).rows;
    if(!members.length||members.length>128) throw Error('PACKET_MEMBERSHIP_BOUND');
    const bindings=(await db.query(`SELECT *,count(*) OVER ()::int path_count FROM public.atlas_workspace_source_bindings
      WHERE repo_id=$1 AND workspace_revision=$2 AND canonical_source_ref=$3 LIMIT 129`,
      ['deeds-web-app',plan.targetWorkspace,p.source_ref])).rows;
    if(bindings.length!==1) {
      results.push({packetKey:key,disposition:'REVIEW_SOURCE_BINDING',memberCount:members.length}); continue;
    }
    const source=readContainedSourceBytesV1(REPO_ROOT,p.source_ref);
    const chunks=(await db.query(`SELECT id::text,chunk_id,source_ref,relative_path,source_revision,workspace_revision,
      content,content_hash,file_content_hash,representation_revision,lineage_binding_checksum,lineage_producer_revision
      FROM public.codebase_chunk_index WHERE id=ANY($1::uuid[]) LIMIT 129`,[members.map(m=>m.chunk_row_id)])).rows;
    const byId=new Map(chunks.map(c=>[c.id,c]));
    const unique=new Set(members.map(m=>m.canonical_chunk_id)).size===members.length &&
      new Set(members.map(m=>m.chunk_row_id)).size===members.length;
    const exact=unique && chunks.length===members.length && p.source_revision===sha(source) &&
      !!p.lineage_binding_checksum && !!p.lineage_producer_revision && members.every(m=>{
        const c=byId.get(m.chunk_row_id);
        return c && c.chunk_id===m.canonical_chunk_id && c.source_ref===p.source_ref &&
          c.source_revision===p.source_revision && c.workspace_revision===p.workspace_revision_key &&
          c.lineage_binding_checksum===p.lineage_binding_checksum && m.source_ref===p.source_ref &&
          m.source_revision===p.source_revision && m.revision_status==='PROVEN' &&
          m.membership_status===(members.length===1?'EXACT_SINGLE_MEMBER':'EXACT_MULTI_MEMBER') &&
          !!m.lineage_producer_revision && !!m.source_namespace;
      });
    const assessments=[];
    if(exact) for(const m of members) {
      const c=byId.get(m.chunk_row_id);
      const a=verifyRebindChunkV1({id:c.id,chunkId:c.chunk_id,sourceRef:p.source_ref,
        sourceRevision:p.source_revision,storedWorkspace:p.workspace_revision_key,targetWorkspace:plan.targetWorkspace},
        c,source,bindings[0],[p.source_revision]);
      assessments.push(a);
    }
    results.push({packetKey:key,sourceRef:p.source_ref,sourceRevision:p.source_revision,
      historicalWorkspace:p.workspace_revision_key,expectedPacketChecksum:p.lineage_binding_checksum,
      targetBindingChecksum:bindings[0].binding_checksum,memberCount:members.length,exactHistoricalMembership:exact,
      members:assessments,disposition:!exact?'REVIEW_HISTORICAL_MEMBERSHIP':
      assessments.some(a=>a.mirrorPolicy!=='ELIGIBLE')?'REVIEW_CHUNK_MIRROR_CONFLICT':'REVIEW_PACKET_REBIND',
      casEligible:false});
  }
  await db.query('ROLLBACK');
  const report={schema:'atlas.wave35.whole-packet-rebind-plan.v1',planSha256:sha(planBytes),
    linksSha256:sha(linkBytes),targetWorkspace:plan.targetWorkspace,results,
    canonicalAuthority:false,productionAdmission:false,writesPerformed:false,casEligible:false};
  writeFileSync('.tmp/review/wave35-whole-packet-rebind-plan-v1.json',JSON.stringify(report,null,2)+'\n',{flag:'wx'});
  console.log(JSON.stringify({packets:results.length,exactHistorical:results.filter(r=>r.exactHistoricalMembership).length,
    members:results.reduce((n,r)=>n+r.memberCount,0),casEligible:false}));
} finally {try {await db.query('ROLLBACK');} finally {await db.end();}}
