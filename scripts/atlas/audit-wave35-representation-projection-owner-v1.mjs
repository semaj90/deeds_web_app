import { writeFileSync } from 'node:fs';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';
import { proposeEg2RegistryRepresentationRevisionV1 } from './lib/eg2-turbo8-projection-input-contract-v1.mjs';

const db=new pg.Client({connectionString:resolveDatabaseUrl(loadRepoEnv()),connectionTimeoutMillis:5000});
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await db.query("SET LOCAL statement_timeout = '15s'");
  if ((await db.query('SELECT current_database() db')).rows[0].db !== 'legal_ai_db') throw Error('DATABASE_SCOPE');
  const registry=(await db.query(`SELECT representation_id,schema_version,upstream_model_id,upstream_revision,
    tokenizer_revision,artifact_digest,native_dimensions,output_dimensions,dimension_method,normalization,
    pooling,quantization,input_role,prompt_template_id,prompt_template_revision,max_input_tokens,truncation_policy
    FROM public.atlas_representations WHERE representation_id=$1`,['semantic_768_eg2_trt_rtx_v1'])).rows;
  if(registry.length!==1) throw Error('REGISTRY_SCOPE');
  const digest=proposeEg2RegistryRepresentationRevisionV1(registry[0]);
  const columns=(await db.query(`SELECT column_name, data_type FROM information_schema.columns
    WHERE table_schema='public' AND table_name='atlas_packet_registry_projections' ORDER BY ordinal_position`)).rows;
  const matches=columns.length ? (await db.query(`SELECT projection_id,packet_key,status,representation_id,
    representation_revision,model_revision,projection_checksum,write_policy FROM public.atlas_packet_registry_projections
    WHERE representation_revision=$1 OR representation_id=$2 ORDER BY projection_id LIMIT 129`,
  [digest,registry[0].representation_id])).rows : [];
  const body={schema:'atlas.wave35.representation-projection-owner.v1',registryDigest:digest,
    columns,matches:matches.slice(0,128),truncated:matches.length>128,
    integerMappingProven:false,reason:'Projection records do not define the atlas_packets integer revision mapping.',
    writesPerformed:false,productionAdmission:false};
  writeFileSync('.tmp/review/wave35-representation-projection-owner-v1.json',JSON.stringify(body,null,2)+'\n',{flag:'wx'});
  console.log(JSON.stringify({columns:columns.length,matchingProjectionRows:matches.length,integerMappingProven:false,writes:0}));
} finally {try {await db.query('ROLLBACK');} finally {await db.end();}}
