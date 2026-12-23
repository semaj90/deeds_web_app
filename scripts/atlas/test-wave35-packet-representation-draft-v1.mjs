import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';

const base='sveltekit-frontend/drizzle/manual/20261223_atlas_packet_source_representation_revision_DRAFT';
const up=readFileSync(base+'.sql','utf8'), down=readFileSync(base+'.rollback.sql','utf8');
const sha=s=>createHash('sha256').update(s).digest('hex');
const match=/CHECK \((source_representation_revision IS NULL[\s\S]*?)\) NOT VALID/.exec(up);
if(!match || !down.includes('ROLLBACK_REFUSED_SOURCE_REPRESENTATION_REVISIONS_PRESENT')) throw Error('DRAFT_CONTRACT');
const cases=[
  [null,null,true],['semantic_768','sha256:'+'a'.repeat(64),true],
  [null,'sha256:'+'a'.repeat(64),false],[' ','sha256:'+'a'.repeat(64),false],
  ['semantic_768','1',false],['semantic_768','sha256:'+'A'.repeat(64),false],
  ['semantic_768',null,true]
];
const db=new pg.Client({connectionString:resolveDatabaseUrl(loadRepoEnv()),connectionTimeoutMillis:5000});
await db.connect();
try {
  await db.query('BEGIN READ ONLY');
  const results=[];
  for(const [id,revision,expected] of cases){
    const {rows}=await db.query('SELECT COALESCE(('+match[1]+'),false) accepted FROM (SELECT $1::text source_representation_id,$2::text source_representation_revision) x',[id,revision]);
    if(rows[0].accepted!==expected) throw Error('CHECK_CASE_FAILED');
    results.push({id,revision,accepted:rows[0].accepted});
  }
  await db.query('ROLLBACK');
  writeFileSync('.tmp/review/wave35-packet-representation-draft-test-v1.json',JSON.stringify({
    schema:'atlas.wave35.packet-representation-draft-test.v1',upSha256:sha(up),downSha256:sha(down),
    results,ddlExecuted:false,rollbackExecuted:false,productionAdmission:false
  },null,2)+'\n',{flag:'wx'});
  console.log(JSON.stringify({cases:results.length,ddlExecuted:false}));
} finally {try {await db.query('ROLLBACK');} finally {await db.end();}}
