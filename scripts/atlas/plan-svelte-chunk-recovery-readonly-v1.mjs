import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
import { loadRepoEnv, resolveDatabaseUrl, REPO_ROOT } from './connection-config.mjs';
import { readContainedSourceBytesV1 } from './lib/eg2-write-authority-guard-v1.mjs';
import { qualifyNormalizedLineEndingSpanV1 } from './lib/chunk-source-span-v1.mjs';
import { classifyChunkRecoveryV1 } from './lib/chunk-recovery-disposition-v1.mjs';
import { validateEg2Fp32ProjectionInputV1 } from './lib/eg2-qdrant-projection-payload-v1.mjs';
import { encodeRetrievalDocument } from '../../sveltekit-frontend/src/lib/server/atlas/embedding/embeddinggemma-task-representation-v1.ts';

const [cohortPath, output] = process.argv.slice(2);
if (!cohortPath || !/^\.tmp\/review\/[\w.-]+\.json$/.test(output ?? '')) throw Error('NEW_SCRATCH_OUTPUT_REQUIRED');
const sha = value => createHash('sha256').update(value).digest('hex');
const stable = value => Array.isArray(value) ? `[${value.map(stable).join(',')}]`
  : value && typeof value === 'object' ? `{${Object.keys(value).sort().map(k => JSON.stringify(k)+':'+stable(value[k])).join(',')}}`
  : JSON.stringify(value);
const bytes = readFileSync(cohortPath);
const cohort = JSON.parse(bytes);
const {checksum, ...body} = cohort;
if (cohort.schema !== 'atlas.svelte-source-test-cohort.v1' || checksum !== 'sha256:'+sha(stable(body)) ||
    cohort.ordinalMapSha256 !== 'sha256:'+sha(stable(cohort.ordinalMap)) ||
    cohort.repoId !== 'deeds-web-app' || !/^sha256:[a-f0-9]{64}$/.test(cohort.workspaceRevision ?? '') ||
    !Array.isArray(cohort.files) || cohort.files.length > 64 || !cohort.files.length ||
    new Set(cohort.files.map(f=>f.sourceRef)).size !== cohort.files.length) throw Error('COHORT_INVALID');
if (stable(cohort.files.map(({ordinal,sourceRef,sourceRevision,workspaceRevision,contentDigest}) =>
    ({ordinal,sourceRef,sourceRevision,workspaceRevision,contentDigest}))) !== stable(cohort.ordinalMap) ||
    cohort.files.some((f,i)=>f.ordinal!==i || f.workspaceRevision!==cohort.workspaceRevision ||
      f.relativePath!==f.sourceRef || !/^sha256:[a-f0-9]{64}$/.test(f.sourceRevision ?? ''))) throw Error('COHORT_MAP_MISMATCH');
const files = new Map(cohort.files.map(f=>[f.sourceRef,f]));
const {Client} = createRequire(new URL('../../sveltekit-frontend/package.json',import.meta.url))('pg');
const db = new Client({connectionString:resolveDatabaseUrl(loadRepoEnv()),connectionTimeoutMillis:5000,
  query_timeout:20000,options:'-c default_transaction_read_only=on'});
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const identity=(await db.query("select current_database() database,current_setting('transaction_read_only') read_only")).rows[0];
  if(identity.read_only!=='on') throw Error('READ_ONLY_REQUIRED');
  const rows=(await db.query(`select c.id::text id,c.chunk_id,c.relative_path,c.source_ref,c.source_revision,c.workspace_revision,
    c.content,c.content_hash,c.file_content_hash,c.metadata->'source_span' source_span,
    b.source_revision bound_revision,b.content_digest,b.byte_length,b.binding_checksum,b.producer_revision,
    e.embedding_count,e.input_sha256,e.model_revision,e.vector,e.representation_id,e.input_truncated,
    count(b.canonical_source_ref) over(partition by c.id) binding_count
    from public.codebase_chunk_index c left join public.atlas_workspace_source_bindings b
      on b.repo_id=$1 and b.workspace_revision=$2 and b.canonical_source_ref=c.source_ref
    left join lateral (select count(*) embedding_count,min(input_sha256) input_sha256,
      min(model_revision) model_revision,min(embedding_fp32::text) vector,min(representation_id) representation_id,
      bool_or(input_truncated is distinct from false) input_truncated from public.codebase_chunk_eg2_embeddings
      where source_id=c.id and representation_id='semantic_768_eg2_trt_rtx_v1') e on true
    where c.source_ref=any($3::text[]) order by c.id limit 5001`,
    [cohort.repoId,cohort.workspaceRevision,[...files.keys()]])).rows;
  if(rows.length>5000) throw Error('COHORT_ROW_LIMIT_EXCEEDED');
  const sourceCache=new Map(), idCounts=new Map();
  for(const r of rows) idCounts.set(r.id,(idCounts.get(r.id)??0)+1);
  const results=[...new Map(rows.map(r=>[r.id,r])).values()].map(r=>{
    const f=files.get(r.source_ref);let sourceVerified=false,span=null,sourceChecks={};
    try {
      if(!sourceCache.has(r.source_ref)) sourceCache.set(r.source_ref,readContainedSourceBytesV1(REPO_ROOT,f.relativePath));
      const source=sourceCache.get(r.source_ref);
      span=qualifyNormalizedLineEndingSpanV1({sourceBytes:source,chunkContent:r.content,sourceRef:r.source_ref});
      const hash=sha(`${f.relativePath}:${r.chunk_id?.split(':').at(-1)}:${r.content}`);
      sourceChecks={localRevision:'sha256:'+sha(source)===f.sourceRevision && f.contentDigest===f.sourceRevision,
        storedSourceRevision:r.source_revision===f.sourceRevision,
        storedFileHash:String(r.file_content_hash??'').replace(/^sha256:/,'')===sha(source),
        uniqueSpan:span.status==='BYTE_MATCH_NOT_ADMITTED',
        chunkIdentity:r.chunk_id===`fullrepo:${f.relativePath}:${r.chunk_id?.split(':').at(-1)}`,
        chunkHash:r.content_hash===hash};
      sourceVerified=Object.values(sourceChecks).every(Boolean);
    } catch {}
    const expectedBindingChecksum=sha(`${cohort.repoId}:${cohort.workspaceRevision}:${r.source_ref}:${r.bound_revision}:${String(r.content_digest??'').replace(/^sha256:/,'')}:${r.byte_length}:${r.producer_revision}`);
    const bindingVerified=Number(r.binding_count)===1 && r.bound_revision===f.sourceRevision &&
      String(r.content_digest??'').replace(/^sha256:/,'')===f.sourceRevision.slice(7) &&
      Number(r.byte_length)===sourceCache.get(r.source_ref)?.length &&
      r.binding_checksum===expectedBindingChecksum && !!r.producer_revision;
    const embeddingPresent=Number(r.embedding_count)>0;
    const embeddingInputMatches=Number(r.embedding_count)===1 &&
      r.input_sha256===encodeRetrievalDocument(r.content,r.relative_path??f.relativePath).formattedTextChecksum;
    let vectorStatus='NOT_PRESENT';
    if (embeddingPresent) {
      try {
        if (Number(r.embedding_count)!==1) throw Error('EMBEDDING_AMBIGUOUS');
        validateEg2Fp32ProjectionInputV1({...r,workspace_revision:cohort.workspaceRevision,embedding_text:r.vector});
        vectorStatus='FP32_SHAPE_MODEL_AND_NORM_VALID';
      } catch (error) { vectorStatus=String(error.message).slice(0,100); }
    }
    const disposition=classifyChunkRecoveryV1({sourceVerified,bindingVerified,
      identityUnique:idCounts.get(r.id)===1 && (!embeddingPresent || vectorStatus==='FP32_SHAPE_MODEL_AND_NORM_VALID'),
      storedWorkspace:r.workspace_revision,targetWorkspace:cohort.workspaceRevision,sourceRevision:r.source_revision,
      boundSourceRevision:r.bound_revision,embeddingPresent,embeddingInputMatches,
      chunkerRevision:sourceVerified?'fullrepo-path-ordinal-content-sha256-v1':null});
    const reviewReasons=disposition==='REVIEW' ? [
      ...Object.entries(sourceChecks).filter(([,ok])=>!ok).map(([key])=>key),
      ...(!bindingVerified?['bindingUnverified']:[]),
      ...(idCounts.get(r.id)!==1?['identityAmbiguous']:[]),
      ...(embeddingPresent && vectorStatus!=='FP32_SHAPE_MODEL_AND_NORM_VALID'?[vectorStatus]:[]),
    ] : [];
    return {id:r.id,chunkId:r.chunk_id,sourceRef:r.source_ref,sourceRevision:r.source_revision,
      storedWorkspace:r.workspace_revision,targetWorkspace:cohort.workspaceRevision,sourceVerified,bindingVerified,
      sourceChecks,reviewReasons,spanStatus:span?.status??null,spanReason:span?.reason??null,disposition,
      embeddingCount:Number(r.embedding_count),embeddingInputMatches:embeddingPresent?embeddingInputMatches:null,
      vectorStatus,embeddingQualification:'PROJECTION_AND_PACKET_READBACK_REQUIRED'};
  });
  await db.query('ROLLBACK');
  const counts=results.reduce((a,r)=>(a[r.disposition]=(a[r.disposition]??0)+1,a),{});
  const report={schema:'atlas.svelte-chunk-recovery-plan.v1',identity,cohortSha256:sha(bytes),
    ordinalMapSha256:cohort.ordinalMapSha256,workspaceRevision:cohort.workspaceRevision,
    selectedFiles:files.size,rows:results.length,counts,results,writesPerformed:false,canonicalAuthority:false,
    limitations:['BIND is a proposal only','FP32 validation does not establish projection or packet remapping']};
  const json=JSON.stringify(report,null,2);writeFileSync(output,json,{flag:'wx'});
  console.log(JSON.stringify({output,rows:results.length,counts,sha256:sha(json)}));
} finally {await db.query('ROLLBACK').catch(()=>{});await db.end();}
