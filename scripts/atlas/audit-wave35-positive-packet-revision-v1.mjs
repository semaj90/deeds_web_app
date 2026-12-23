import { writeFileSync } from 'node:fs';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';

const db = new pg.Client({connectionString:resolveDatabaseUrl(loadRepoEnv()),connectionTimeoutMillis:5000});
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await db.query("SET LOCAL statement_timeout = '15s'");
  if ((await db.query('SELECT current_database() db')).rows[0].db !== 'legal_ai_db') throw Error('DATABASE_SCOPE');
  const packets=(await db.query(`SELECT packet_key,source_ref,source_revision,workspace_revision_key,
    representation_revision,source_representation_id,projection_representation_id,encoder_revision,
    embedding_digest,lineage_binding_checksum,lineage_producer_revision
    FROM public.atlas_packets WHERE representation_revision > 0 ORDER BY packet_key LIMIT 129`)).rows;
  if(packets.length>128) throw Error('SCOPE_LIMIT');
  const registry=(await db.query(`SELECT representation_id,schema_version,upstream_revision,artifact_digest
    FROM public.atlas_representations WHERE representation_id=$1`,['semantic_768_eg2_trt_rtx_v1'])).rows;
  const body={schema:'atlas.wave35.positive-packet-revision.v1',packets,registry,
    integerDigestBridgeProven:false,reason:'Positive integer alone does not bind the packet encoder to the EG2 registry digest.',
    writesPerformed:false,productionAdmission:false};
  writeFileSync('.tmp/review/wave35-positive-packet-revision-v1.json',JSON.stringify(body,null,2)+'\n',{flag:'wx'});
  console.log(JSON.stringify({packets:packets.length,encoderRevisions:packets.map(p=>p.encoder_revision),
    registryRows:registry.length,bridgeProven:false,writes:0}));
} finally { try {await db.query('ROLLBACK');} finally {await db.end();} }
