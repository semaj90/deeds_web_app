import {execFileSync} from 'node:child_process';
import {readFileSync,writeFileSync} from 'node:fs';
import {sha256} from './webgpu-spec-index-v1.mjs';
import {buildBm25CorpusReferenceV1,scoreBm25QueryV1} from './sparse/lib/bm25-corpus-reference-v1.mjs';
import {rankedBinaryMetricsV1} from './lib/frozen-symbol-lexical-structural-eval-v1.mjs';
import {fuseRRF} from './lib/phase89-rrf.mjs';
const dir=process.argv[2];
if(!/^\.tmp\/review\/webgpu-domain-\d+$/.test(dir))throw Error('DIR');
const read=f=>readFileSync(dir+'/'+f);
const manifest=JSON.parse(read('manifest.json'));
const raw=read('review.ndjson');
if(sha256(raw)!==manifest.files['review.ndjson']||sha256(readFileSync(manifest.html))!==manifest.revision)throw Error('SOURCE_DRIFT');
const queries=raw.toString().trim().split('\n').map(JSON.parse);
const sql="BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SELECT current_database(),current_user,current_schema(),current_setting('search_path'),current_setting('transaction_read_only'); SELECT json_build_object('vector',c.content_embedding::text,'uuid',c.id,'url',p.url,'fetcher',p.fetcher,'parser',p.parser_revision,'pageHash',p.content_hash,'revision',c.evidence_revision,'id',c.chunk_id,'anchor',c.section_anchor,'text',c.text,'checksum',c.chunk_checksum,'embedded',c.content_embedding IS NOT NULL,'point',c.qdrant_point_id) FROM public.atlas_external_doc_pages p JOIN public.atlas_external_doc_chunks c ON c.page_id=p.id WHERE p.url = 'https://www.w3.org/TR/webgpu/' ORDER BY c.ordinal,c.id; ROLLBACK;";
const lines=execFileSync('docker',['exec','legal-ai-postgres','psql','-X','-U','legal_admin','-d','legal_ai_db','-At','-v','ON_ERROR_STOP=1','-c',sql],{encoding:'utf8',maxBuffer:16e6}).trim().split(/\r?\n/);
if(lines[1]!==manifest.pgProfile||!lines[1].endsWith('|on')||lines.at(-1)!=='ROLLBACK')throw Error('PROFILE');
const docs=lines.slice(2,-1).map(JSON.parse);
if(!docs.length||docs.some(d=>'sha256:'+d.pageHash!==manifest.revision))throw Error('PAGE_DRIFT');
async function api(port,path,body){
 const res=await fetch('http://127.0.0.1:'+port+path,{signal:AbortSignal.timeout(90000),...(body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})});
 if(!res.ok)throw Error(path+' '+res.status+' '+(await res.text()).slice(0,120));return res.json();
}
const names=(await api(6333,'/collections')).result.collections.map(c=>c.name).filter(n=>/turbo8|^external_programming_docs_768$/.test(n));
const ids=docs.flatMap(d=>[d.id,d.uuid]);
const matches=[];
for(const name of names){
 let offset;
 do{
 const page=(await api(6333,'/collections/'+name+'/points/scroll',{limit:128,with_vector:false,with_payload:['pg_id','chunk_id','source_id','representation_id','embedding_model_revision','model_revision','chunk_evidence_revision','chunk_checksum'],offset,filter:{should:['pg_id','chunk_id','source_id'].map(key=>({key,match:{any:ids}}))}})).result;
 for(const p of page.points)matches.push({name,id:p.id,...p.payload});
 offset=page.next_page_offset;
 }while(offset!=null&&matches.length<2000);
 if(offset!=null)throw Error('INCOMPLETE_SCROLL');
}
console.log(names,matches.length);
import {externalDocProjectionPointIdV1,cosineReadbackV1} from './lib/external-doc-projection-readback-v1.mjs';
const legacy=docs.map(d=>externalDocProjectionPointIdV1(d.id));
const direct=[];
for(const name of names){
 const response=await api(6333,'/collections/'+name+'/points',{ids:[...legacy,...docs.map(d=>d.uuid)],with_payload:['chunk_id','pg_id','chunk_checksum','embedding_model_revision'],with_vector:false});
 for(const p of response.result) direct.push({name,id:p.id,...p.payload});
}
console.log('direct point candidates',direct.length);
const health=await api(8094,'/health');
if(health.provider_mode!=='cpu'||health.artifact_manifest_sha256!=='ddb234314f18df88f8997f1d252e2b673c14a9ced053b601af23319ea49ee996')throw Error('CPU_PIN');
const pins={expected_artifact_manifest_sha256:health.artifact_manifest_sha256,expected_instance_id:health.instance_id,expected_worker_source_sha256:health.worker_source_sha256};
let tokenizer;
const inputs=[];
async function embed(texts){
 const result=[];
 for(let i=0;i<texts.length;i+=4){
 const batch=texts.slice(i,i+4);
 const x=await api(8094,'/embed',{texts:batch,dims:[768],reject_over_context:true,...pins});
 tokenizer??=x.tokenizer_sha256;
 if(!tokenizer||x.tokenizer_sha256!==tokenizer||x.model_id!==health.model_id||x.truncated_count!==0||x.count!==batch.length||Object.entries(pins).some(([k,v])=>x[k.slice(9)]!==v))throw Error('EMBED_DRIFT');
 const vectors=x.embeddings['768']??x.embeddings;
 for(const v of vectors){
 const n=Math.hypot(...v);
 if(v.length!==768||!Number.isFinite(n)||!n)throw Error('VECTOR');
 result.push(v.map(t=>t/n));
 }
 inputs.push(...batch.map(sha256));
 }
 return result;
}
const docsText=docs.map(d=>'title: none | text: '+d.text);
for(let i=0;i<docs.length;i+=4){
 const batch=docsText.slice(i,i+4);
 const t=await api(8094,'/tokenize',{texts:batch});
 t.token_counts.forEach((n,j)=>{if(n>512)docsText[i+j]=Array.from(batch[j]).slice(0,Math.floor(450*Array.from(batch[j]).length/n)).join('')});
}
const vectors=await embed(docsText);
const trace=docs.map((d,i)=>{
 const cosine=d.vector?cosineReadbackV1(d.vector,vectors[i]):null;
 const points=[...matches,...direct].filter(p=>p.chunk_id===d.id&&p.chunk_checksum===d.checksum);
 return {id:d.id,uuid:d.uuid,revision:d.revision,checksum:d.checksum,storedPoint:d.point,legacyCandidate:legacy[i],points,cosine,
   storedModelRevision:null,storedVectorHash:d.vector?sha256(d.vector):null,inputHash:inputs[i],shortened:docsText[i]!=='title: none | text: '+d.text};
});
const tracePath=dir+'/trace-'+Date.now()+'.json';
writeFileSync(tracePath,JSON.stringify({profile:lines[1],pins,tokenizer,names,direct,trace,authority:'PROPOSAL_ONLY'},null,2),{flag:'wx'});
console.log(tracePath,trace.filter(r=>r.cosine>=0.999).length);
if(process.argv.includes('--trace-only'))process.exit(0);
const qv=await embed(queries.map(q=>'task: search result | query: '+q.query));
const corpus=buildBm25CorpusReferenceV1(docs.map((d,ordinal)=>({candidateId:d.id,ordinal,sourceRef:d.url+'#'+d.anchor,sourceRevision:sha256(d.text),workspaceRevision:manifest.revision,sourceBytes:Buffer.from(d.text),text:d.text,byteStart:0,byteEnd:Buffer.byteLength(d.text),contentSha256:sha256(d.text).slice(7)})));
const results=queries.map((q,i)=>{
 const relevant=new Set(docs.filter(d=>q.expectedAnchor&&d.anchor===q.expectedAnchor).map(d=>d.id));
 const bm25=scoreBm25QueryV1(corpus,q.query).scores.filter(r=>r.score>0);
 const eg2=vectors.map((v,j)=>({candidateId:docs[j].id,score:v.reduce((sum,t,k)=>sum+t*qv[i][k],0)})).sort((a,b)=>b.score-a.score);
 const hybrid=fuseRRF([bm25,eg2],null,r=>r.candidateId);
 return {query:q.query,expected:q.expectedAnchor,available:relevant.size,...Object.fromEntries(Object.entries({bm25,eg2,hybrid}).map(([k,v])=>[k,{metrics:rankedBinaryMetricsV1(v,relevant,5),top:v.slice(0,5).map(r=>r.candidateId)}]))};
});
const eligible=results.filter(r=>r.available);
const summary=Object.fromEntries(['bm25','eg2','hybrid'].map(k=>[k,Object.fromEntries(['recall','ndcg','reciprocalRank'].map(m=>[m,eligible.length?eligible.reduce((s,r)=>s+r[k].metrics[m],0)/eligible.length:null]))]));
const report={scope:'CPU reference only, page hash as snapshot, stored vector producer unknown, no negative labels scored',trainingEligible:false,productionAdmission:false,canonicalAuthority:false,profile:lines[1],sql,revision:manifest.revision,dataset:sha256(raw),names,matches,model:health.model_id,pins,tokenizer,inputs,docs:docs.map(({text,vector,...d},i)=>({...d,textHash:sha256(text),prefixShortened:docsText[i]!=='title: none | text: '+text})),results,summary};
writeFileSync(dir+'/hybrid.json',JSON.stringify(report,null,2),{flag:'wx'});
console.log({eligible:eligible.length,summary});
