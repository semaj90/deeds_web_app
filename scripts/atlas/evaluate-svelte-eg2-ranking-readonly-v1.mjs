import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { loadRepoEnv, resolveDatabaseUrl, REPO_ROOT } from './connection-config.mjs';
import { readContainedSourceBytesV1 } from './lib/eg2-write-authority-guard-v1.mjs';
import { qualifyNormalizedLineEndingSpanV1, qualifyChunkSourceSpanV1 } from './lib/chunk-source-span-v1.mjs';
import { buildBm25CorpusReferenceV1, scoreBm25QueryV1 } from './sparse/lib/bm25-corpus-reference-v1.mjs';
import { validateEg2Fp32ProjectionInputV1 } from './lib/eg2-qdrant-projection-payload-v1.mjs';
import { encodeRetrievalDocument } from '../../sveltekit-frontend/src/lib/server/atlas/embedding/embeddinggemma-task-representation-v1.ts';
import { cosineV1, recallV1 } from './lib/eg2-ranking-diagnostic-math-v1.mjs';

const sha = x => createHash('sha256').update(x).digest('hex');
const [input, output] = process.argv.slice(2);
if (!input || !/^\.tmp\/review\/[\w.-]+\.json$/.test(output ?? '')) throw Error('USAGE_INPUT_NEW_SCRATCH_OUTPUT');
const bytes = readFileSync(input);
const plan = JSON.parse(bytes);
if (plan.schema !== 'atlas.svelte-chunk-recovery-plan.v1' || plan.writesPerformed !== false) throw Error('PLAN_INVALID');
const candidates = plan.results.filter(r => r.disposition === 'BIND' && r.sourceVerified &&
  r.bindingVerified && r.embeddingInputMatches && r.vectorStatus === 'FP32_SHAPE_MODEL_AND_NORM_VALID')
  .sort((a,b) => a.id.localeCompare(b.id));
if (candidates.length < 11 || candidates.length > 1000 || new Set(candidates.map(r=>r.id)).size !== candidates.length)
  throw Error('COHORT_INVALID');
const { Client } = createRequire(new URL('../../sveltekit-frontend/package.json',import.meta.url))('pg');
const db = new Client({connectionString:resolveDatabaseUrl(loadRepoEnv(process.env)),
  connectionTimeoutMillis:5000, query_timeout:30000, options:'-c default_transaction_read_only=on'});
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const identity=(await db.query("select current_database() database,current_setting('transaction_read_only') read_only")).rows[0];
  if(identity.read_only!=='on') throw Error('READ_ONLY_REQUIRED');
  const rows=(await db.query(`select c.id::text id,c.chunk_id,c.source_ref,c.source_revision,c.relative_path,
    c.content,c.content_hash,c.file_content_hash,e.input_sha256,e.model_revision,e.representation_id,
    e.input_truncated,e.embedding_fp32::text vector
    from public.codebase_chunk_index c join public.codebase_chunk_eg2_embeddings e on e.source_id=c.id
    where c.id=any($1::uuid[]) and e.representation_id='semantic_768_eg2_trt_rtx_v1'`,
    [candidates.map(r=>r.id)])).rows;
  const byId = new Map();
  for (const r of rows) {
    if(byId.has(r.id)) throw Error('DUPLICATE_CANONICAL_ROW');
    byId.set(r.id,r);
  }
  const files = JSON.parse(readFileSync('.tmp/review/svelte-source-test-cohort-v1.json','utf8'));
  if(files.workspaceRevision!==plan.workspaceRevision || files.ordinalMapSha256!==plan.ordinalMapSha256)
    throw Error('FROZEN_COHORT_MISMATCH');
  const sourceByRef = new Map(files.files.map(f=>[f.sourceRef,f]));
  const sourceCache = new Map();
  const verified = [], rejected = [];
  for (const c of candidates) {
    try {
      const r=byId.get(c.id), f=sourceByRef.get(c.sourceRef);
      if(!r || !f || r.chunk_id!==c.chunkId || r.source_ref!==c.sourceRef ||
         r.source_revision!==c.sourceRevision || f.sourceRevision!==c.sourceRevision ||
         r.relative_path!==f.relativePath) throw Error('SOURCE_IDENTITY');
      if(!sourceCache.has(f.sourceRef)) sourceCache.set(f.sourceRef,readContainedSourceBytesV1(REPO_ROOT,f.relativePath));
      const source=sourceCache.get(f.sourceRef);
      if('sha256:'+sha(source)!==f.sourceRevision ||
         String(r.file_content_hash??'').replace(/^sha256:/,'')!==sha(source) ||
         r.content_hash!==sha(`${f.relativePath}:${r.chunk_id.split(':').at(-1)}:${r.content}`) ||
         qualifyNormalizedLineEndingSpanV1({sourceBytes:source,chunkContent:r.content,sourceRef:r.source_ref}).status!=='BYTE_MATCH_NOT_ADMITTED')
        throw Error('SOURCE_BYTES');
      if(encodeRetrievalDocument(r.content,r.relative_path).formattedTextChecksum!==r.input_sha256)
        throw Error('INPUT_RECIPE');
      validateEg2Fp32ProjectionInputV1({...r,workspace_revision:plan.workspaceRevision,embedding_text:r.vector});
      const vector=JSON.parse(r.vector);
      if(vector.length!==768) throw Error('VECTOR_SHAPE');
      cosineV1(vector,vector);
      verified.push({...r,vector});
    } catch(e) { rejected.push({id:c.id,reason:String(e.message).slice(0,100)}); }
  }
  await db.query('ROLLBACK');
  const queryRows = verified.filter((_,i)=>i%Math.max(1,Math.floor(verified.length/24))===0).slice(0,24);
  if(verified.length<11 || !queryRows.length) throw Error('INSUFFICIENT_VERIFIED_ROWS');
  const results=[];
  for(const [collection,dim] of [['codebase_chunks_eg2_768_turbo8',768],['codebase_chunks_eg2_mrl512_turbo8',512]]) {
    const pointsById=new Map();
    for(let offset=0;offset<verified.length;offset+=64) {
      const ids=verified.slice(offset,offset+64).map(r=>r.id);
      const response=await fetch(`http://127.0.0.1:6333/collections/${collection}/points/scroll`,{
        method:'POST',headers:{'content-type':'application/json'},
        body:JSON.stringify({filter:{must:[{key:'pg_id',match:{any:ids}}]},limit:64,with_payload:true,with_vector:true}),
        signal:AbortSignal.timeout(30000)});
      if(!response.ok) throw Error('QDRANT_READ_FAILED');
      for(const p of (await response.json()).result.points) {
        const id=p.payload?.pg_id;
        if(!ids.includes(id) || pointsById.has(id)) throw Error('POINT_IDENTITY_AMBIGUOUS');
        pointsById.set(id,p);
      }
    }
    const eligible=[], excluded=[];
    for(const r of verified) {
      const p=pointsById.get(r.id), v=p?.payload;
      try {
        if(!p || p.id!==r.id || v.source_ref!==r.source_ref || v.source_revision!==r.source_revision ||
           v.input_sha256!==r.input_sha256 || v.model_revision!==r.model_revision ||
           v.representation_id!==r.representation_id+(dim===512?'_mrl512':''))
          throw Error('PAYLOAD_IDENTITY');
        const vector=p.vector?.content;
        if(!Array.isArray(vector) || vector.length!==dim || cosineV1(r.vector.slice(0,dim),vector)<0.999)
          throw Error('VECTOR_PARITY');
        eligible.push({r,point:p.id,vector});
      } catch(e) {excluded.push({id:r.id,reason:String(e.message).slice(0,100)});}
    }
    if(eligible.length<11) {results.push({collection,dim,eligible:eligible.length,excluded,cases:[]});continue;}
    const cases=[];
    for(const q of queryRows) {
      if(!eligible.some(x=>x.r.id===q.id)) continue;
      const pool=eligible.filter(x=>x.r.id!==q.id);
      const rank=(width)=>pool.map(x=>({id:x.r.id,score:cosineV1(q.vector.slice(0,width),x.r.vector.slice(0,width))}))
        .sort((a,b)=>b.score-a.score||a.id.localeCompare(b.id)).slice(0,10).map(x=>x.id);
      const reference=rank(768), projected=rank(dim);
      const start=performance.now();
      const response=await fetch(`http://127.0.0.1:6333/collections/${collection}/points/query`,{
        method:'POST',headers:{'content-type':'application/json'},
        body:JSON.stringify({query:q.vector.slice(0,dim),using:'content',limit:10,with_payload:false,with_vector:false,
          filter:{must:[{has_id:pool.map(x=>x.point)}]}}),signal:AbortSignal.timeout(30000)});
      if(!response.ok) throw Error('QDRANT_QUERY_FAILED');
      const hits=(await response.json()).result.points;
      const latencyMs=performance.now()-start;
      if(hits.some(h=>!pool.some(x=>x.point===h.id) || !Number.isFinite(h.score))) throw Error('QUERY_IDENTITY');
      const actual=hits.map(h=>h.id);
      cases.push({queryId:q.id,recallVs768:recallV1(reference,actual),
        recallVsProjection:recallV1(projected,actual),projectionRecallVs768:recallV1(reference,projected),latencyMs});
    }
    const mean=k=>cases.length?cases.reduce((s,c)=>s+c[k],0)/cases.length:null;
    const lat=cases.map(c=>c.latencyMs).sort((a,b)=>a-b);
    const percentile=p=>lat.length?lat[Math.ceil(p*lat.length)-1]:null;
    results.push({collection,dim,eligible:eligible.length,excluded,queries:cases.length,
      meanRecallVs768:mean('recallVs768'),meanRecallVsProjection:mean('recallVsProjection'),
      meanProjectionRecallVs768:mean('projectionRecallVs768'),p50Ms:percentile(.5),p95Ms:percentile(.95),cases});
  }
  const report={schema:'atlas.svelte-eg2-ranking-diagnostic.v1',identity,planSha256:sha(bytes),
    ordinalMapSha256:plan.ordinalMapSha256,workspaceRevision:plan.workspaceRevision,
    candidateCount:candidates.length,verifiedCount:verified.length,rejected,results,
    writesPerformed:false,productionAdmission:false,
    limitations:['BIND proposals are not admitted serving bindings.','Self-excluded restricted candidate pool; no judged relevance or full-corpus proof.',
      'PostgreSQL and Qdrant reads are not atomic.']};
  // Native TurboVec challenger uses the same verified rows and deterministic queries.
  process.env.RAYON_NUM_THREADS='2';
  const turbo=createRequire(import.meta.url)('../../crates/turbovec-napi');
  report.turbovec=[];
  report.exactMrl=[];
  for(const dim of [512,256,128]) {
    const cases=queryRows.map(q=>{
      const pool=verified.filter(r=>r.id!==q.id);
      const rank=width=>pool.map(r=>({id:r.id,score:cosineV1(q.vector.slice(0,width),r.vector.slice(0,width))}))
        .sort((a,b)=>b.score-a.score||a.id.localeCompare(b.id)).slice(0,10).map(r=>r.id);
      return {queryId:q.id,recallVs768:recallV1(rank(768),rank(dim))};
    });
    report.exactMrl.push({dim,meanRecallVs768:cases.reduce((s,c)=>s+c.recallVs768,0)/cases.length,cases});
  }
  for(const dim of [128,64]) {
    const docs=Float32Array.from(verified.flatMap(r=>r.vector.slice(0,dim)));
    const queries=Float32Array.from(queryRows.flatMap(r=>r.vector.slice(0,dim)));
    const start=performance.now();
    const result=turbo.hintTurbovecTopk(docs,queries,dim,4,11);
    const elapsedMs=performance.now()-start;
    if(result.indices.length!==queryRows.length*11) throw Error('TURBOVEC_RESULT_SHAPE');
    const cases=queryRows.map((q,i)=>{
      const exact=verified.filter(r=>r.id!==q.id).map(r=>({id:r.id,score:cosineV1(q.vector,r.vector)}))
        .sort((a,b)=>b.score-a.score||a.id.localeCompare(b.id)).slice(0,10).map(r=>r.id);
      const actual=result.indices.slice(i*11,(i+1)*11).map(j=>verified[j]?.id);
      if(actual.some(id=>!id) || new Set(actual).size!==actual.length) throw Error('TURBOVEC_IDENTITY');
      return {queryId:q.id,recallVs768:recallV1(exact,actual.filter(id=>id!==q.id).slice(0,10))};
    });
    report.turbovec.push({dim,bits:4,queries:cases.length,buildAndQueryMs:elapsedMs,
      meanRecallVs768:cases.reduce((s,c)=>s+c.recallVs768,0)/cases.length,cases});
  }
  const lexicalDocs=[];
  for(const r of verified) {
    const sourceBytes=sourceCache.get(r.source_ref);
    const span=qualifyChunkSourceSpanV1({sourceBytes,chunkContent:r.content,sourceRef:r.source_ref});
    if(span.status!=='BYTE_MATCH_NOT_ADMITTED') continue;
    lexicalDocs.push({candidateId:r.id,sourceRef:r.source_ref,sourceRevision:r.source_revision,
      workspaceRevision:plan.workspaceRevision,ordinal:lexicalDocs.length,byteStart:span.startByte,
      byteEnd:span.endByte,contentSha256:sha(Buffer.from(r.content)),sourceBytes,text:r.content});
  }
  if(lexicalDocs.length>=11) {
    const start=performance.now(), bm=buildBm25CorpusReferenceV1(lexicalDocs);
    const buildMs=performance.now()-start;
    const cases=[];
    for(const d of lexicalDocs.filter((_,i)=>i%Math.max(1,Math.floor(lexicalDocs.length/8))===0).slice(0,8)) {
      const query=d.sourceRef.split('/').at(-1).replace(/\.svelte$/,'');
      const t=performance.now(), ranked=scoreBm25QueryV1(bm,query).scores;
      cases.push({queryId:d.candidateId,sourceRank:ranked.findIndex(x=>x.candidateId===d.candidateId)+1,
        positiveHits:ranked.filter(x=>x.score>0).length,latencyMs:performance.now()-t});
    }
    report.bm25={rows:lexicalDocs.length,buildMs,receiptSha256:bm.receiptSha256,
      vocabularyRevision:bm.vocabularyRevision,cases,scope:'FILENAME_SELF_LOOKUP_DIAGNOSTIC'};
  } else report.bm25={rows:lexicalDocs.length,blocked:'INSUFFICIENT_EXACT_BYTE_SPANS'};
  writeFileSync(output,JSON.stringify(report,null,2),{flag:'wx'});
  // Pass a bounded numeric batch through stdin without persisting vectors.
  const spectralOutput=process.argv[4];
  if(spectralOutput) {
    if(!/^\.tmp\/review\/[\w.-]+\.json$/.test(spectralOutput)) throw Error('NUMERIC_OUTPUT_INVALID');
    const subset=verified.slice(0,128);
    const payload=Buffer.alloc(subset.length*768*4);
    subset.forEach((r,i)=>r.vector.forEach((v,j)=>payload.writeFloatLE(v,(i*768+j)*4)));
    const metadata={shape:[subset.length,768],payloadSha256:sha(payload),planSha256:sha(bytes),
      workspaceRevision:plan.workspaceRevision,ordinalIds:subset.map(r=>r.id),sourceRefs:subset.map(r=>r.source_ref)};
    const child=spawnSync(process.platform==='win32'?'.venv/Scripts/python.exe':'.venv/bin/python',
      ['scripts/atlas/evaluate-svelte-spectral-readonly-v1.py',JSON.stringify(metadata),spectralOutput],
      {input:payload,encoding:'utf8',timeout:60000,maxBuffer:1024*1024,
       env:{...process.env,OPENBLAS_NUM_THREADS:'2',OMP_NUM_THREADS:'2',MKL_NUM_THREADS:'2',PYTHONPATH:'python'}});
    if(child.status!==0) throw Error('SPECTRAL_DIAGNOSTIC_FAILED '+String(child.stderr).slice(0,500));
    console.log(child.stdout.trim());
    const rffOutput=process.argv[5];
    if(rffOutput) {
      if(!/^\.tmp\/review\/[\w.-]+\.json$/.test(rffOutput)) throw Error('RFF_OUTPUT_INVALID');
      const rff=spawnSync(process.platform==='win32'?'.venv/Scripts/python.exe':'.venv/bin/python',
        ['scripts/atlas/evaluate-svelte-rff-readonly-v1.py',JSON.stringify(metadata),rffOutput],
        {input:payload,encoding:'utf8',timeout:120000,maxBuffer:1024*1024,
         env:{...process.env,OPENBLAS_NUM_THREADS:'2',OMP_NUM_THREADS:'2',MKL_NUM_THREADS:'2',PYTHONPATH:'python'}});
      if(rff.status!==0) throw Error('RFF_DIAGNOSTIC_FAILED '+String(rff.stderr).slice(0,500));
      console.log(rff.stdout.trim());
    }
    const clusterOutput=process.argv[6];
    if(clusterOutput) {
      if(!/^\.tmp\/review\/[\w.-]+\.json$/.test(clusterOutput)) throw Error('CLUSTER_OUTPUT_INVALID');
      const cluster=spawnSync(process.platform==='win32'?'.venv/Scripts/python.exe':'.venv/bin/python',
        ['scripts/atlas/evaluate-svelte-clusters-readonly-v1.py',JSON.stringify(metadata),clusterOutput],
        {input:payload,encoding:'utf8',timeout:120000,maxBuffer:1024*1024,
         env:{...process.env,OPENBLAS_NUM_THREADS:'2',OMP_NUM_THREADS:'2',MKL_NUM_THREADS:'2',PYTHONPATH:'python'}});
      if(cluster.status!==0) throw Error('CLUSTER_DIAGNOSTIC_FAILED '+String(cluster.stderr).slice(0,500));
      console.log(cluster.stdout.trim());
    }
  }
  console.log(JSON.stringify({verified:verified.length,rejected:rejected.length,
    results:results.map(({collection,eligible,queries,meanRecallVs768,meanRecallVsProjection,meanProjectionRecallVs768,p50Ms,p95Ms})=>
      ({collection,eligible,queries,meanRecallVs768,meanRecallVsProjection,meanProjectionRecallVs768,p50Ms,p95Ms})),output}));
} finally {await db.query('ROLLBACK').catch(()=>{});await db.end();}
