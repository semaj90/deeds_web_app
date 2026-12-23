import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import pg from 'pg';
import { REPO_ROOT,loadRepoEnv,resolveDatabaseUrl } from './connection-config.mjs';
import { readContainedSourceBytesV1 } from './lib/eg2-write-authority-guard-v1.mjs';
const sha=b=>'sha256:'+createHash('sha256').update(b).digest('hex');
const read=p=>readFileSync('.tmp/review/'+p);
const planBytes=read('wave35-historical-chunk-reuse-v2.json'),linksBytes=read('wave35-reusable-chunk-memberships-v3.json');
const plan=JSON.parse(planBytes),links=JSON.parse(linksBytes),report=JSON.parse(read('wave35-whole-packet-rebind-plan-v1.json'));
if(report.planSha256!==sha(planBytes)||report.linksSha256!==sha(linksBytes)||
  report.targetWorkspace!==plan.targetWorkspace||report.casEligible!==false||report.writesPerformed!==false||
  report.productionAdmission!==false) throw Error('REPORT_BINDING');
const expectedKeys=[...new Set(links.results.flatMap(r=>r.historicalPacketKeys))].sort();
if(JSON.stringify(report.results.map(r=>r.packetKey).sort())!==JSON.stringify(expectedKeys)) throw Error('PACKET_SET');
const db=new pg.Client({connectionString:resolveDatabaseUrl(loadRepoEnv()),connectionTimeoutMillis:5000});
await db.connect(); let membersVerified=0;
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await db.query("SET LOCAL statement_timeout = '15s'");
  for(const r of report.results) {
    const p=(await db.query(`SELECT source_ref,source_revision,workspace_revision_key,lineage_binding_checksum
      FROM public.atlas_packets WHERE packet_key=$1`,[r.packetKey])).rows[0];
    if(!p||p.source_ref!==r.sourceRef||p.source_revision!==r.sourceRevision||
      p.workspace_revision_key!==r.historicalWorkspace||p.lineage_binding_checksum!==r.expectedPacketChecksum||
      sha(readContainedSourceBytesV1(REPO_ROOT,r.sourceRef))!==r.sourceRevision) throw Error('PACKET_DRIFT');
    const rows=(await db.query(`SELECT l.canonical_chunk_id,l.chunk_row_id::text,l.source_ref,l.source_revision,
      l.revision_status,l.membership_status,c.chunk_id,c.source_ref AS chunk_ref,c.source_revision AS chunk_rev,
      c.workspace_revision,c.lineage_binding_checksum,c.content,c.content_hash,c.file_content_hash
      FROM public.atlas_packet_chunk_lineage l JOIN public.codebase_chunk_index c ON c.id=l.chunk_row_id
      WHERE l.packet_key=$1 ORDER BY l.canonical_chunk_id LIMIT 129`,[r.packetKey])).rows;
    if(rows.length!==r.memberCount||rows.length!==r.members.length||rows.length>128||
      new Set(rows.map(x=>x.chunk_row_id)).size!==rows.length) throw Error('MEMBER_SET');
    const source=readContainedSourceBytesV1(REPO_ROOT,r.sourceRef);
    for(const m of rows) {
      const a=r.members.find(x=>x.chunkRowId===m.chunk_row_id&&x.canonicalChunkId===m.canonical_chunk_id);
      const ord=m.chunk_id?.split(':').at(-1);
      if(!a||m.canonical_chunk_id!==m.chunk_id||m.source_ref!==r.sourceRef||m.chunk_ref!==r.sourceRef||
        m.source_revision!==r.sourceRevision||m.chunk_rev!==r.sourceRevision||
        m.workspace_revision!==r.historicalWorkspace||m.lineage_binding_checksum!==r.expectedPacketChecksum||
        m.revision_status!=='PROVEN'||!['EXACT_SINGLE_MEMBER','EXACT_MULTI_MEMBER'].includes(m.membership_status)||
        m.chunk_id!=='fullrepo:'+r.sourceRef+':'+ord||m.content_hash!==sha(r.sourceRef+':'+ord+':'+m.content).slice(7)||
        m.file_content_hash!==sha(source).slice(7)||a.mirrorPolicy!=='CHUNK_BINDING_WORKSPACE_REVISION_CONFLICT')
        throw Error('MEMBER_DRIFT');
      membersVerified++;
    }
    if(r.casEligible!==false||r.disposition!=='REVIEW_CHUNK_MIRROR_CONFLICT') throw Error('UNSAFE_DISPOSITION');
  }
} finally {try {await db.query('ROLLBACK');} finally {await db.end();}}
console.log(JSON.stringify({packetsVerified:report.results.length,membersVerified,casEligible:false}));
