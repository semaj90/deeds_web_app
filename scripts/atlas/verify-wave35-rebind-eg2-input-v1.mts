import { readFileSync,writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import pg from 'pg';
import { loadRepoEnv,resolveDatabaseUrl } from './connection-config.mjs';
import { encodeRetrievalDocument } from '../../sveltekit-frontend/src/lib/server/atlas/embedding/embeddinggemma-task-representation-v1.ts';
import { validateEg2Fp32ProjectionInputV1 } from './lib/eg2-qdrant-projection-payload-v1.mjs';
const sha=(b:Buffer)=>'sha256:'+createHash('sha256').update(b).digest('hex');
const input=readFileSync('.tmp/review/wave35-packet-rebind-review-v1.json');
const reviews=JSON.parse(input.toString()).reviews as Array<{packetKey:string;sourceRevision:string;members:Array<{chunkRowId:string}>}>;
if(reviews.length!==5) throw Error('SCOPE');
const db=new pg.Client({connectionString:resolveDatabaseUrl(loadRepoEnv()),connectionTimeoutMillis:5000});
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await db.query("SET LOCAL statement_timeout = '15s'");
  const state=(await db.query("SELECT current_database() db,current_setting('transaction_read_only') ro")).rows[0];
  if(state.db!=='legal_ai_db'||state.ro!=='on') throw Error('READ_ONLY_REQUIRED');
  const results=[];
  for(const r of reviews) {
    const rows=(await db.query(`SELECT c.id::text,c.chunk_id,c.content,c.relative_path,c.source_revision,
      c.workspace_revision,e.representation_id,e.model_revision,e.input_sha256,e.input_truncated,
      e.embedding_fp32::text embedding_text
      FROM public.codebase_chunk_index c LEFT JOIN public.codebase_chunk_eg2_embeddings e
        ON e.source_id=c.id AND e.representation_id='semantic_768_eg2_trt_rtx_v1'
      WHERE c.id=ANY($1::uuid[]) LIMIT 129`,[r.members.map(m=>m.chunkRowId)])).rows;
    if(rows.length>128) throw Error('EMBEDDING_BOUND');
    const members=rows.map(row=>{
      const inputMatches=!!row.input_sha256 && row.input_sha256===encodeRetrievalDocument(row.content,row.relative_path).formattedTextChecksum;
      let vectorValid=false,reason:string|null=null;
      try { validateEg2Fp32ProjectionInputV1(row); vectorValid=true; }
      catch(e) {reason=e instanceof Error?e.message:'VECTOR_INVALID';}
      return {chunkRowId:row.id,representationId:row.representation_id,modelRevision:row.model_revision,
        inputSha256:row.input_sha256,inputMatches,vectorValid,inputTruncated:row.input_truncated,
        sourceRevisionMatches:row.source_revision===r.sourceRevision,reason};
    });
    const unique=new Set(members.map(m=>m.chunkRowId));
    if(unique.size!==r.members.length || members.length!==r.members.length) throw Error('EMBEDDING_CARDINALITY');
    results.push({packetKey:r.packetKey,members});
  }
  await db.query('ROLLBACK');
  const all=results.flatMap(r=>r.members);
  const report={schema:'atlas.wave35.rebind-eg2-input.v1',reviewSha256:sha(input),results,
    inputMatches:all.filter(m=>m.inputMatches).length,vectorValid:all.filter(m=>m.vectorValid).length,
    writesPerformed:false,productionAdmission:false,projectionAdmission:false};
  writeFileSync('.tmp/review/wave35-rebind-eg2-input-v1.json',JSON.stringify(report,null,2)+'\n',{flag:'wx'});
  console.log(JSON.stringify({members:all.length,inputMatches:report.inputMatches,vectorValid:report.vectorValid}));
} finally {try {await db.query('ROLLBACK');} finally {await db.end();}}
