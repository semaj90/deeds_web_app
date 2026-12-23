import { readFileSync,writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import pg from 'pg';
import { REPO_ROOT,loadRepoEnv,resolveDatabaseUrl } from './connection-config.mjs';
import { readContainedSourceBytesV1 } from './lib/eg2-write-authority-guard-v1.mjs';
import { validateCurrentSourceAuthorityInputsV1 } from './lib/current-source-lineage-readback-v1.mjs';
import { buildPacketRebindReviewV1 } from './lib/wave35-packet-rebind-review-v1.mjs';
const sha=b=>'sha256:'+createHash('sha256').update(b).digest('hex');
const read=p=>readFileSync(p);
const a=read('docs/reports/workspace-revision-tournament-admission-v1.json'),admission=JSON.parse(a);
const f=read(admission.preflightPath),m=read(admission.manifestPath);
const authority=validateCurrentSourceAuthorityInputsV1({admission,preflight:JSON.parse(f),manifest:JSON.parse(m),
  admissionReceiptSha256:sha(a),preflightSha256:sha(f),manifestSha256:sha(m)});
const planBytes=read('.tmp/review/wave35-whole-packet-rebind-plan-v1.json'),plan=JSON.parse(planBytes);
if(!authority.valid||plan.targetWorkspace!==authority.workspaceRevision||plan.results.length!==5||
  plan.writesPerformed!==false) throw Error('SCOPE');
const db=new pg.Client({connectionString:resolveDatabaseUrl(loadRepoEnv()),connectionTimeoutMillis:5000});
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await db.query("SET LOCAL statement_timeout = '15s'");
  const state=(await db.query("SELECT current_database() db,current_setting('transaction_read_only') ro")).rows[0];
  if(state.db!=='legal_ai_db'||state.ro!=='on') throw Error('READ_ONLY_REQUIRED');
  const reviews=[];
  for(const r of plan.results) {
    const packets=(await db.query('SELECT * FROM public.atlas_packets WHERE packet_key=$1',[r.packetKey])).rows;
    if(packets.length!==1||packets[0].lineage_binding_checksum!==r.expectedPacketChecksum) throw Error('PACKET_DRIFT');
    const packet=packets[0],sourceBytes=readContainedSourceBytesV1(REPO_ROOT,packet.source_ref);
    const bindings=(await db.query(`SELECT * FROM public.atlas_workspace_source_bindings
      WHERE repo_id='deeds-web-app' AND canonical_source_ref=$1 AND workspace_revision=$2 LIMIT 2`,
      [packet.source_ref,authority.workspaceRevision])).rows;
    if(bindings.length!==1||bindings[0].binding_checksum!==r.targetBindingChecksum) throw Error('BINDING_DRIFT');
    const members=(await db.query(`SELECT l.canonical_chunk_id,l.chunk_row_id::text,l.source_ref,l.source_revision,
      l.source_namespace,l.membership_status,l.revision_status,l.lineage_producer_revision AS member_producer,
      c.chunk_id,c.source_ref AS chunk_source_ref,c.relative_path,c.source_revision AS chunk_source_revision,
      c.workspace_revision,c.lineage_binding_checksum,c.lineage_producer_revision AS chunk_producer,
      c.representation_revision,c.content,c.content_hash,c.file_content_hash
      FROM public.atlas_packet_chunk_lineage l JOIN public.codebase_chunk_index c ON c.id=l.chunk_row_id
      WHERE l.packet_key=$1 ORDER BY l.canonical_chunk_id LIMIT 129`,[r.packetKey])).rows;
    if(members.length!==r.memberCount) throw Error('MEMBER_SET_DRIFT');
    reviews.push(buildPacketRebindReviewV1({packet,members,binding:bindings[0],sourceBytes,
      authority:{...authority,scope:authority.admissionScope}}));
  }
  await db.query('ROLLBACK');
  const report={schema:'atlas.wave35.packet-rebind-review-set.v1',planSha256:sha(planBytes),
    admissionSha256:sha(a),reviews,canonicalAuthority:false,productionAdmission:false,writesPerformed:false};
  writeFileSync('.tmp/review/wave35-packet-rebind-review-v1.json',JSON.stringify(report,null,2)+'\n',{flag:'wx'});
  console.log(JSON.stringify({packets:reviews.length,members:reviews.reduce((n,r)=>n+r.members.length,0),executionAllowed:false}));
} finally {try {await db.query('ROLLBACK');} finally {await db.end();}}
