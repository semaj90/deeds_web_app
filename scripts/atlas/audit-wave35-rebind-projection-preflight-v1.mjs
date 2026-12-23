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
    const packets=(await db.query(`SELECT packet_key,source_ref,source_revision,workspace_revision_key,
      lineage_binding_checksum,representation_revision FROM public.atlas_packets WHERE packet_key=$1`,[r.packetKey])).rows;
    const p=packets[0];
    if(packets.length!==1 || p.source_ref!==r.sourceRef || p.source_revision!==r.sourceRevision ||
      p.workspace_revision_key!==r.expected.workspaceRevision ||
      p.lineage_binding_checksum!==r.expected.bindingChecksum) throw Error('PACKET_DRIFT');
    const legacyFeatures=(await db.query(`SELECT packet_key FROM public.atlas_packet_features
      WHERE packet_key=$1 LIMIT 129`,[r.packetKey])).rows;
    if(legacyFeatures.length>128) throw Error('LEGACY_FEATURE_BOUND');
    const features=(await db.query(`SELECT feature_revision FROM public.atlas_observation_feature_rows
      WHERE packet_key=$1 LIMIT 129`,[r.packetKey])).rows;
    if(features.length>128) throw Error('FEATURE_BOUND');
    const members=(await db.query(`SELECT id::text,representation_revision,lineage_producer_revision
      FROM public.codebase_chunk_index WHERE id=ANY($1::uuid[]) LIMIT 129`,
      [r.members.map(m=>m.chunkRowId)])).rows;
    if(members.length!==r.members.length) throw Error('MEMBER_DRIFT');
    const representations=[...new Set(members.map(m=>m.representation_revision).filter(v=>v!==null))];
    const featureRevisions=[...new Set(features.map(f=>f.feature_revision).filter(v=>v!==null))];
    results.push({packetKey:r.packetKey,packetRepresentation:p.representation_revision,
      chunkRepresentations:representations,featureRevisions,featureRows:features.length,legacyFeatureRows:legacyFeatures.length,
      missingChunkProducer:members.filter(m=>!m.lineage_producer_revision).length,
      missingChunkRepresentation:members.filter(m=>!m.representation_revision).length,
      graphRevision:null,graphRevisionEvidence:'NOT_ESTABLISHED_BY_THIS_READ',
      projectionReady:false,blockers:['GRAPH_REVISION_UNPROVEN','PRODUCER_REVISION_UNRESOLVED',
        ...(!p.representation_revision||!representations.length?['REPRESENTATION_REVISION_UNPROVEN']:[]),
        ...(!featureRevisions.length?['FEATURE_REVISION_UNPROVEN']:[])]});
  }
  await db.query('ROLLBACK');
  const report={schema:'atlas.wave35.rebind-projection-preflight.v1',reviewSha256:sha(bytes),results,
    writesPerformed:false,productionAdmission:false,executionAllowed:false};
  writeFileSync('.tmp/review/wave35-rebind-projection-preflight-v1.json',JSON.stringify(report,null,2)+'\n',{flag:'wx'});
  console.log(JSON.stringify({packets:results.length,projectionReady:0,
    missingChunkProducer:results.reduce((n,r)=>n+r.missingChunkProducer,0)}));
} finally {try {await db.query('ROLLBACK');} finally {await db.end();}}
