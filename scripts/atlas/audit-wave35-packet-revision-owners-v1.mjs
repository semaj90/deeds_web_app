import { readFileSync,writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import pg from 'pg';
import { loadRepoEnv,resolveDatabaseUrl } from './connection-config.mjs';
const sha=b=>'sha256:'+createHash('sha256').update(b).digest('hex');
const bytes=readFileSync('.tmp/review/wave35-packet-rebind-review-v1.json'), reviews=JSON.parse(bytes).reviews;
if(reviews.length!==5 || reviews.some(r=>r.executionAllowed!==false)) throw Error('SCOPE');
const db=new pg.Client({connectionString:resolveDatabaseUrl(loadRepoEnv()),connectionTimeoutMillis:5000});
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await db.query("SET LOCAL statement_timeout = '15s'");
  const state=(await db.query("SELECT current_database() db,current_setting('transaction_read_only') ro")).rows[0];
  if(state.db!=='legal_ai_db'||state.ro!=='on') throw Error('READ_ONLY_REQUIRED');
  const results=[];
  for(const r of reviews) {
    const packet=(await db.query(`SELECT packet_key,source_revision,workspace_revision_key,representation_revision,
      source_representation_id,encoder_revision FROM public.atlas_packets WHERE packet_key=$1`,[r.packetKey])).rows;
    if(packet.length!==1||packet[0].source_revision!==r.sourceRevision||
      packet[0].workspace_revision_key!==r.expected.workspaceRevision) throw Error('PACKET_DRIFT');
    const graph=(await db.query(`SELECT s.snapshot_id::text,s.status,s.workspace_revision,s.graph_revision,
      s.revision_checksum,s.topology_hash,s.finalized_at,count(n.node_key)::int node_matches
      FROM public.atlas_graph_nodes_v2 n JOIN public.atlas_graph_snapshots_v2 s ON s.snapshot_id=n.snapshot_id
      WHERE n.packet_key=$1 AND n.source_revision=$2 AND s.workspace_revision=$3
      GROUP BY s.snapshot_id,s.status,s.workspace_revision,s.graph_revision,s.revision_checksum,s.topology_hash,s.finalized_at
      LIMIT 129`,[r.packetKey,r.sourceRevision,r.target.workspaceRevision])).rows;
    const features=(await db.query(`SELECT feature_revision,representation_id,representation_revision,
      workspace_revision,source_revision FROM public.atlas_observation_feature_rows
      WHERE packet_key=$1 LIMIT 129`,[r.packetKey])).rows;
    const embeddings=(await db.query(`SELECT source_id::text,representation_id,model_revision,input_sha256,input_truncated
      FROM public.codebase_chunk_eg2_embeddings WHERE source_id=ANY($1::uuid[]) LIMIT 257`,
      [r.members.map(m=>m.chunkRowId)])).rows;
    if(graph.length>128||features.length>128||embeddings.length>256) throw Error('OWNER_BOUND');
    results.push({packetKey:r.packetKey,sourceRevision:r.sourceRevision,targetWorkspace:r.target.workspaceRevision,
      packetRepresentation:packet[0],graphSnapshots:graph,featureRows:features,embeddingRows:embeddings,
      graphRevisionQualified:false,featureRevisionQualified:false,representationQualified:false,
      blockers:['GRAPH_ADMISSION_RECEIPT_UNVERIFIED','QUERY_FEATURE_BINDING_UNVERIFIED','REPRESENTATION_CONTRACT_UNVERIFIED']});
  }
  await db.query('ROLLBACK');
  const report={schema:'atlas.wave35.packet-revision-owner-audit.v1',reviewSha256:sha(bytes),results,
    writesPerformed:false,executionAllowed:false,productionAdmission:false};
  writeFileSync('.tmp/review/wave35-packet-revision-owner-audit-v1.json',JSON.stringify(report,null,2)+'\n',{flag:'wx'});
  console.log(JSON.stringify({packets:results.length,graphSnapshots:results.reduce((n,r)=>n+r.graphSnapshots.length,0),
    featureRows:results.reduce((n,r)=>n+r.featureRows.length,0),embeddingRows:results.reduce((n,r)=>n+r.embeddingRows.length,0)}));
} finally {try {await db.query('ROLLBACK');} finally {await db.end();}}
