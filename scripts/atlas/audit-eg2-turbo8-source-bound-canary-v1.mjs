import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {loadRepoEnv,resolveDatabaseUrl} from './connection-config.mjs';
import {eg2Turbo8Mrl512RecipeRevisionV1,buildEg2Turbo8RevisionFieldsV1,proposeEg2RegistryRepresentationRevisionV1,checkEg2Turbo8RegistryRevisionV1} from './lib/eg2-turbo8-projection-input-contract-v1.mjs';
import {validateEg2Fp32ProjectionInputV1} from './lib/eg2-qdrant-projection-payload-v1.mjs';
import {createSourceBindingResolverV1,snapshotBindingFetcherV1} from './lib/source-binding-resolver-v1.mjs';
import {readContainedSourceBytesV1} from './lib/eg2-write-authority-guard-v1.mjs';
import {assessEg2Turbo8CurrentSourceBytesV1} from './lib/eg2-turbo8-projection-input-contract-v1.mjs';
import {compareEg2ProjectionReadbackV1} from './lib/eg2-projection-numerical-readback-v1.mjs';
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
function float32Digest(values) {
 if(!Array.isArray(values)||values.some(x=>!Number.isFinite(x))) throw Error('INVALID_FLOAT32');
 const bytes=Buffer.alloc(values.length*4);
 values.forEach((x,i)=>bytes.writeFloatLE(x,i*4));
 return sha(bytes);
}
function projectReference(full,dim) {
 if(dim===768) return full.map(Math.fround);
 const prefix=full.slice(0,dim), norm=Math.sqrt(prefix.reduce((s,x)=>s+x*x,0));
 if(!Number.isFinite(norm)||norm===0) throw Error('INVALID_PREFIX_NORM');
 return prefix.map(x=>Math.fround(x/norm));
}
await db.connect();
try {
 await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
 const identity=(await db.query("select current_database() database,current_setting('transaction_read_only') read_only")).rows[0];
 if(identity.read_only!=='on') throw Error('READ_ONLY_REQUIRED');
 const registry=(await db.query('select * from public.atlas_representations where representation_id=any($1::text[])',
  [['semantic_768_eg2_trt_rtx_v1','semantic_768_eg2_trt_rtx_v1_mrl512']])).rows;
 const registryById=new Map(registry.map(r=>[r.representation_id,r]));
 if(registry.length!==2 || registryById.size!==2 || registry.some(r=>r.verification_status!=='SAMPLE_VERIFIED'))
  throw Error('REPRESENTATION_REGISTRY_UNQUALIFIED');
 const canonical=(await db.query(`select e.source_id::text id,e.representation_id,e.model_revision,e.input_sha256,
 e.input_truncated,e.embedding_fp32::text vector,c.source_ref,c.source_revision,c.chunk_id,c.content_hash,c.relative_path,c.content,
 e.content_hash embedding_hash
 from public.codebase_chunk_eg2_embeddings e join public.codebase_chunk_index c on c.id=e.source_id
 where e.source_id=any($1::uuid[]) and e.representation_id='semantic_768_eg2_trt_rtx_v1'`,[rows.map(r=>r.chunkRowId)])).rows;
 // Resolve the bounded source identities through the full binding primary key.
 // Joining the entire workspace here can scan its bindings before filtering IDs.
 const bindings=(await db.query(`select canonical_source_ref,source_revision,content_digest,producer_revision,byte_length,binding_checksum,workspace_revision
 from public.atlas_workspace_source_bindings where repo_id='deeds-web-app' and workspace_revision=$1
 and canonical_source_ref=any($2::text[])`,[receipt.workspaceRevision,canonical.map(c=>c.source_ref)])).rows;
 const resolveBinding=createSourceBindingResolverV1(snapshotBindingFetcherV1(bindings));
 for(const c of canonical) {
  const b=resolveBinding({workspaceRevision:receipt.workspaceRevision,sourceRef:c.source_ref});
  if(b?.sourceRevision===c.source_revision) Object.assign(c,{binding_checksum:b.bindingChecksum,workspace_revision:b.workspaceRevision});
 }
 const byId=new Map(canonical.map(r=>[r.id,r]));
 if(byId.size!==canonical.length) throw Error('AMBIGUOUS_CANONICAL_ROWS');
 // Historical workspace stamps cannot establish the current source bytes.
 // Read each bounded source independently and retain the distinction in the report.
 const currentBytes=new Map(rows.map(r=>{
   try {
     const bytes=readContainedSourceBytesV1(process.cwd(),r.sourceRef);
     const c=byId.get(r.chunkRowId);
     return [r.chunkRowId,assessEg2Turbo8CurrentSourceBytesV1({sourceBytes:bytes,sourceRef:r.sourceRef,
       sourceRevision:r.sourceRevision,content:c?.content,relativePath:c?.relative_path,inputSha256:r.inputSha256})];
   } catch { return [r.chunkRowId,{status:'CURRENT_BYTES_UNREADABLE',byteLength:null}]; }
 }));
 const results=[];
 for(const [collection,dim] of [['codebase_chunks_eg2_768_turbo8',768],['codebase_chunks_eg2_mrl512_turbo8',512]]) {
  const representationId='semantic_768_eg2_trt_rtx_v1'+(dim===512?'_mrl512':'');
  const rep=registryById.get(representationId);
  if(!rep || Number(rep.output_dimensions)!==dim) throw Error('REPRESENTATION_REGISTRY_MISMATCH');
  const proposedRepresentationRevision=proposeEg2RegistryRepresentationRevisionV1(rep);
  const projectionRevision=eg2Turbo8Mrl512RecipeRevisionV1();
  const res=await fetch('http://127.0.0.1:6333/collections/'+collection+'/points/scroll',{method:'POST',
   headers:{'content-type':'application/json'},body:JSON.stringify({limit:rows.length+1,with_payload:true,with_vector:true,
    filter:{must:[{key:'pg_id',match:{any:rows.map(r=>r.chunkRowId)}}]}}),signal:AbortSignal.timeout(20000)});
  if(!res.ok) throw Error('QDRANT_READ_FAILED');
  const {points,next_page_offset}= (await res.json()).result;
  if(next_page_offset!=null || points.length>rows.length) throw Error('QDRANT_POINT_CARDINALITY_DRIFT');
  const cases=rows.map(r=>{
   const c=byId.get(r.chunkRowId), matches=points.filter(p=>p.payload?.pg_id===r.chunkRowId);
   const p=matches[0],v=p?.payload,issues=[];
   const sourceReadback=currentBytes.get(r.chunkRowId);
   if(sourceReadback?.status!=='EXACT_CURRENT_BYTES') issues.push('CURRENT_SOURCE_BYTES_UNQUALIFIED');
   if(!sourceReadback?.spanVerified) issues.push('CURRENT_SOURCE_SPAN_UNQUALIFIED');
   if(!sourceReadback?.inputDigestMatches) issues.push('CURRENT_INPUT_DIGEST_UNQUALIFIED');
   if(!c || c.chunk_id!==r.chunkId || c.source_ref!==r.sourceRef || c.source_revision!==r.sourceRevision
    || c.content_hash!==r.proof.storedChunkHash || c.embedding_hash!==c.content_hash || c.binding_checksum!==r.proof.bindingChecksum
    || c.model_revision!==r.modelRevision || c.input_sha256!==r.inputSha256 || c.representation_id!==r.representationId
    || c.input_truncated!==false || !c.vector) issues.push('CANONICAL_LINEAGE_MISMATCH');
   if(matches.length!==1 || p?.id!==r.chunkRowId) issues.push('POINT_IDENTITY_MISSING_OR_AMBIGUOUS');
   if(v && (v.source_ref!==r.sourceRef || v.content_hash!==r.proof.storedChunkHash || v.source_revision!==r.sourceRevision || v.model_revision!==r.modelRevision
     || v.input_sha256!==r.inputSha256 || v.representation_id!==r.representationId+(dim===512?'_mrl512':''))) issues.push('PAYLOAD_IDENTITY_MISMATCH');
   let score=null, referenceSha256=null, projectedSha256=null, pointVectorSha256=null, numericalReadback=null;
   try {
     const full=validateEg2Fp32ProjectionInputV1({...c,embedding_text:c.vector});
     const projected=projectReference(full,dim);
     score=cosine(projected,p?.vector?.content);
     referenceSha256=float32Digest(full);
     projectedSha256=float32Digest(projected);
    if(score!==null) {
     pointVectorSha256=float32Digest(p.vector.content);
     numericalReadback=compareEg2ProjectionReadbackV1(projected,p.vector.content);
    }
     if(c.model_revision!==rep.upstream_revision) issues.push('REGISTRY_MODEL_MISMATCH');
   } catch { issues.push('FP32_REFERENCE_UNQUALIFIED'); }
   if(score===null || score<0.999) issues.push('NUMERICAL_PARITY_FAILED');
   if(v?.workspace_revision!==r.workspaceRevision) issues.push('WORKSPACE_BINDING_REQUIRED');
   const required=['representation_revision','projection_revision','projection_input_owner','projection_input_precision',
     ...(dim===512?['mrl_transform_revision','mrl_parent_representation_id']:[])];
   const missing=required.filter(k=>!v?.[k]);
   if(missing.length) issues.push('PROJECTION_METADATA_REQUIRED');
   const revisionIssue=checkEg2Turbo8RegistryRevisionV1(v?.representation_revision,proposedRepresentationRevision,v?.projection_revision);
   if(revisionIssue && revisionIssue!=='REPRESENTATION_REVISION_MISSING') issues.push(revisionIssue);
   if(!missing.length) try {
     const fields=buildEg2Turbo8RevisionFieldsV1({representationRevision:v.representation_revision,
       projectionRevision:v.projection_revision,dimensions:dim});
     if(required.some(k=>v[k]!==fields[k])) issues.push('PROJECTION_METADATA_MISMATCH');
   } catch {issues.push('PROJECTION_METADATA_MISMATCH');}
   return {chunkRowId:r.chunkRowId,sourceRevision:r.sourceRevision,workspaceRevision:r.workspaceRevision,
    currentSourceReadback:currentBytes.get(r.chunkRowId),
    sourceProofChecksum:r.proof.bindingChecksum,sourceRef:r.sourceRef,inputSha256:r.inputSha256,
    pointId:p?.id??null,observedWorkspaceRevision:v?.workspace_revision??null,
    representationId,proposedRepresentationRevision,projectionRevision,
    referenceSha256,projectedSha256,pointVectorSha256,cosine:score,numericalReadback,missing,issues,
    proposalState:issues.some(i=>i!=='WORKSPACE_BINDING_REQUIRED' && i!=='PROJECTION_METADATA_REQUIRED')
      ?'REVIEW_REQUIRED':'PROPOSAL_ONLY',writeAuthorized:false,productionAdmission:false};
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
