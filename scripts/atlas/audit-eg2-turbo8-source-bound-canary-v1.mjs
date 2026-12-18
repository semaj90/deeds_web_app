import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {loadRepoEnv,resolveDatabaseUrl} from './connection-config.mjs';
import {eg2Turbo8Mrl512RecipeRevisionV1,buildEg2Turbo8RevisionFieldsV1} from './lib/eg2-turbo8-projection-input-contract-v1.mjs';
import {validateEg2Fp32ProjectionInputV1} from './lib/eg2-qdrant-projection-payload-v1.mjs';
const sha=x=>createHash('sha256').update(x).digest('hex');
const [receiptPath,output]=process.argv.slice(2);
if (!receiptPath || !/^\.tmp\/review\/[\w.-]+\.json$/.test(output??'')) throw Error('USAGE_RECEIPT_NEW_SCRATCH_OUTPUT');
const receipt=JSON.parse(readFileSync(receiptPath,'utf8'));
const bytes=readFileSync(receipt.evidencePath);
if(receipt.schema!=='atlas.eg2-source-byte-qualification.v1' || receipt.writesPerformed!==false
 || receipt.productionAdmission!==false || receipt.verified!==receipt.checked || receipt.rejected!==0
 || sha(bytes)!==receipt.evidenceSha256) throw Error('SOURCE_RECEIPT_INVALID');
const rows=bytes.toString('utf8').trim().split(/\r?\n/).map(JSON.parse);
if(rows.length>32 || rows.length!==receipt.checked || new Set(rows.map(r=>r.chunkRowId)).size!==rows.length
 || rows.some(r=>r.verified!==true || r.proof?.verified!==true || r.workspaceRevision!==receipt.workspaceRevision
 || r.proof.canonicalAuthority!==false || r.proof.evidenceAdmitted!==false || r.proof.sourceRef!==r.sourceRef
 || r.proof.workspaceRevision!==receipt.workspaceRevision || r.proof.manifestSha256!==receipt.manifestSha256
 || r.proof.sourceRevision!==r.sourceRevision || r.proof.inputSha256!==r.inputSha256)) throw Error('SOURCE_COHORT_INVALID');
const {Client}=createRequire(new URL('../../sveltekit-frontend/package.json',import.meta.url))('pg');
const db=new Client({connectionString:resolveDatabaseUrl(loadRepoEnv(process.env)),connectionTimeoutMillis:5000,
 query_timeout:20000,options:'-c default_transaction_read_only=on'});
function cosine(a,b) {
 if(!Array.isArray(a)||!Array.isArray(b)||a.length!==b.length||a.some(x=>!Number.isFinite(x))||b.some(x=>!Number.isFinite(x))) return null;
 let dot=0,aa=0,bb=0;for(let i=0;i<a.length;i++){dot+=a[i]*b[i];aa+=a[i]*a[i];bb+=b[i]*b[i];}
 return aa>0&&bb>0?dot/Math.sqrt(aa*bb):null;
}
await db.connect();
try {
 await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
 const identity=(await db.query("select current_database() database,current_setting('transaction_read_only') read_only")).rows[0];
 if(identity.read_only!=='on') throw Error('READ_ONLY_REQUIRED');
 const canonical=(await db.query(`select e.source_id::text id,e.representation_id,e.model_revision,e.input_sha256,
 e.input_truncated,e.embedding_fp32::text vector,c.source_ref,c.source_revision,c.chunk_id,c.content_hash,
 e.content_hash embedding_hash,b.binding_checksum,b.workspace_revision
 from public.codebase_chunk_eg2_embeddings e join public.codebase_chunk_index c on c.id=e.source_id
 join public.atlas_workspace_source_bindings b on b.repo_id='deeds-web-app' and b.workspace_revision=$2
 and b.canonical_source_ref=c.source_ref and b.source_revision=c.source_revision
 where e.source_id=any($1::uuid[]) and e.representation_id='semantic_768_eg2_trt_rtx_v1'`,[rows.map(r=>r.chunkRowId),receipt.workspaceRevision])).rows;
 const byId=new Map(canonical.map(r=>[r.id,r]));
 if(byId.size!==canonical.length) throw Error('AMBIGUOUS_CANONICAL_ROWS');
 const results=[];
 for(const [collection,dim] of [['codebase_chunks_eg2_768_turbo8',768],['codebase_chunks_eg2_mrl512_turbo8',512]]) {
  const res=await fetch('http://127.0.0.1:6333/collections/'+collection+'/points/scroll',{method:'POST',
   headers:{'content-type':'application/json'},body:JSON.stringify({limit:rows.length+1,with_payload:true,with_vector:true,
    filter:{must:[{key:'pg_id',match:{any:rows.map(r=>r.chunkRowId)}}]}}),signal:AbortSignal.timeout(20000)});
  if(!res.ok) throw Error('QDRANT_READ_FAILED');
  const {points,next_page_offset}= (await res.json()).result;
  if(next_page_offset!=null || points.length>rows.length) throw Error('QDRANT_POINT_CARDINALITY_DRIFT');
  const cases=rows.map(r=>{
   const c=byId.get(r.chunkRowId), matches=points.filter(p=>p.payload?.pg_id===r.chunkRowId);
   const p=matches[0],v=p?.payload,issues=[];
   if(!c || c.chunk_id!==r.chunkId || c.source_ref!==r.sourceRef || c.source_revision!==r.sourceRevision
    || c.content_hash!==r.proof.storedChunkHash || c.embedding_hash!==c.content_hash || c.binding_checksum!==r.proof.bindingChecksum
    || c.model_revision!==r.modelRevision || c.input_sha256!==r.inputSha256 || c.representation_id!==r.representationId
    || c.input_truncated!==false || !c.vector) issues.push('CANONICAL_LINEAGE_MISMATCH');
   if(matches.length!==1 || p?.id!==r.chunkRowId) issues.push('POINT_IDENTITY_MISSING_OR_AMBIGUOUS');
   if(v && (v.source_ref!==r.sourceRef || v.content_hash!==r.proof.storedChunkHash || v.source_revision!==r.sourceRevision || v.model_revision!==r.modelRevision
     || v.input_sha256!==r.inputSha256 || v.representation_id!==r.representationId+(dim===512?'_mrl512':''))) issues.push('PAYLOAD_IDENTITY_MISMATCH');
   let score=null;
   try {
     const full=validateEg2Fp32ProjectionInputV1({...c,embedding_text:c.vector});
     score=cosine(full.slice(0,dim),p?.vector?.content);
   } catch { issues.push('FP32_REFERENCE_UNQUALIFIED'); }
   if(score===null || score<0.999) issues.push('NUMERICAL_PARITY_FAILED');
   if(v?.workspace_revision!==r.workspaceRevision) issues.push('WORKSPACE_BINDING_REQUIRED');
   const required=['representation_revision','projection_revision','projection_input_owner','projection_input_precision',
     ...(dim===512?['mrl_transform_revision','mrl_parent_representation_id']:[])];
   const missing=required.filter(k=>!v?.[k]);
   if(missing.length) issues.push('PROJECTION_METADATA_REQUIRED');
   else try {
     const fields=buildEg2Turbo8RevisionFieldsV1({representationRevision:v.representation_revision,
       projectionRevision:v.projection_revision,dimensions:dim});
     if(required.some(k=>v[k]!==fields[k])) issues.push('PROJECTION_METADATA_MISMATCH');
   } catch {issues.push('PROJECTION_METADATA_MISMATCH');}
   return {chunkRowId:r.chunkRowId,sourceRevision:r.sourceRevision,workspaceRevision:r.workspaceRevision,
    sourceProofChecksum:r.proof.bindingChecksum,cosine:score,missing,issues,productionAdmission:false};
  });
  results.push({collection,dimensions:dim,pointsObserved:points.length,cases});
 }
 await db.query('ROLLBACK');
 const report={schema:'atlas.eg2-turbo8-source-bound-canary.v1',identity,sourceReceiptSha256:sha(readFileSync(receiptPath)),
  sourceEvidenceSha256:sha(bytes),recipeRevision:eg2Turbo8Mrl512RecipeRevisionV1(),results,writesPerformed:false,
  productionAdmission:false,limitations:['Cross-store reads are not atomic','No historical projection receipt or write authorization inferred']};
 writeFileSync(output,JSON.stringify(report,null,2),{flag:'wx'});
 console.log(JSON.stringify({output,results:results.map(r=>({collection:r.collection,rows:r.cases.length,
  parity:r.cases.filter(c=>c.cosine!==null&&c.cosine>=0.999).length,admitted:0})),writesPerformed:false}));
} finally {await db.query('ROLLBACK').catch(()=>{});await db.end();}
