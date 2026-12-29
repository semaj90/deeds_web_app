import {execFileSync} from 'node:child_process';
import {readFileSync,writeFileSync} from 'node:fs';
import {sha256} from './webgpu-spec-index-v1.mjs';
import {buildBm25CorpusReferenceV1,scoreBm25QueryV1} from './sparse/lib/bm25-corpus-reference-v1.mjs';
import {rankedBinaryMetricsV1} from './lib/frozen-symbol-lexical-structural-eval-v1.mjs';
import {fuseRRF} from './lib/phase89-rrf.mjs';
import {mkdirSync} from 'node:fs';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
const sql=`BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SELECT current_database(),current_user,current_schema(),current_setting('search_path'),current_setting('transaction_read_only');
WITH ranked AS (SELECT c.*,p.product,p.product_version,p.url,row_number() over(partition by domain_class,product order by md5(chunk_id),chunk_id) AS n FROM public.atlas_external_doc_chunks c JOIN public.atlas_external_doc_pages p ON c.page_id=p.id)
SELECT json_build_object('domain',domain_class,'product',product,'version',product_version,'url',url,'anchor',section_anchor,'id',chunk_id,'revision',evidence_revision,'checksum',chunk_checksum,'text',text,'heading',heading_path,'n',n) FROM ranked WHERE n<=2 ORDER BY domain_class,product,n; ROLLBACK;`;
const lines=execFileSync('docker',['exec','legal-ai-postgres','psql','-X','-U','legal_admin','-d','legal_ai_db','-At','-v','ON_ERROR_STOP=1','-c',sql],{encoding:'utf8',maxBuffer:16e6}).trim().split(/\r?\n/);
if(lines[1]!=='legal_ai_db|legal_admin|public|"$user", public|on'||!lines[1].endsWith('|on')||lines.at(-1)!=='ROLLBACK')throw Error('PROFILE');
const docs=lines.slice(2,-1).map(JSON.parse);

if(!docs.length||docs.some(d=>sha256(d.text).slice(7)!==d.checksum.replace(/^sha256:/,'')))throw Error('CHECKSUM');
const manifest={revision:sha256(JSON.stringify(docs.map(d=>[d.id,d.revision,d.checksum])))};
const dir='.tmp/review/domain-sample-'+Date.now();
mkdirSync(dir);
console.log(dir,docs.length);
const queries=docs.filter(d=>d.n===1).map(d=>({...d,query:(d.text.match(/[\p{L}_][\p{L}_0-9-]{3,}/gu)??[]).slice(0,6).join(' ')}));
if(queries.some(q=>!q.query))throw Error('EMPTY_QUERY');
async function api(port,path,body){
 const res=await fetch('http://127.0.0.1:'+port+path,{signal:AbortSignal.timeout(90000),...(body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})});
 if(!res.ok)throw Error(path+' '+res.status+' '+(await res.text()).slice(0,120));return res.json();
}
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
const qv=await embed(queries.map(q=>'task: search result | query: '+q.query));
const corpus=buildBm25CorpusReferenceV1(docs.map((d,ordinal)=>({candidateId:d.id,ordinal,sourceRef:d.url+'#'+d.anchor,sourceRevision:sha256(d.text),workspaceRevision:manifest.revision,sourceBytes:Buffer.from(d.text),text:d.text,byteStart:0,byteEnd:Buffer.byteLength(d.text),contentSha256:sha256(d.text).slice(7)})));

const rows=queries.map((q,i)=>{
 const truth=new Set([q.id]);
 const bm25=scoreBm25QueryV1(corpus,q.query).scores.filter(r=>r.score>0);
 const eg2=vectors.map((v,j)=>({candidateId:docs[j].id,score:v.reduce((sum,t,k)=>sum+t*qv[i][k],0)})).sort((a,b)=>b.score-a.score);
 const hybrid=fuseRRF([bm25,eg2],null,r=>r.candidateId);
 const quote=Array.from(q.text).slice(0,600).join('');
 return {domain:q.domain,product:q.product,version:q.version,query:q.query,reviewStatus:'PENDING',trainingEligible:false,
 citation:{url:q.url,anchor:q.anchor,id:q.id,revision:q.revision,checksum:q.checksum,quote,startByte:0,endByte:Buffer.byteLength(quote)},
 screenshot:i+'.png',...Object.fromEntries(Object.entries({bm25,eg2,hybrid}).map(([k,v])=>[k,{metrics:rankedBinaryMetricsV1(v,truth,5),top:v.slice(0,5).map(r=>r.candidateId)}]))};
});
const files={};
function save(file,data){writeFileSync(dir+'/'+file,data,{flag:'wx'});files[file]=sha256(data)}
save('review.ndjson',rows.map(r=>JSON.stringify(r)).join('\n')+'\n');
const {chromium}=createRequire(resolve('sveltekit-frontend/package.json'))('playwright');
const browser=await chromium.launch({args:['--disable-gpu']});
try{
 const page=await browser.newPage({viewport:{width:1040,height:620}});
 await page.setContent('<style>body{background:#102d38;color:#eef7f6;padding:42px;font:20px/1.5 system-ui}small{color:#95e6ca}p{white-space:pre-wrap;overflow-wrap:anywhere}footer{color:#bad5dc;font-size:15px}</style><small></small><h2></h2><p></p><footer></footer>');
 for(const row of rows){
 await page.evaluate(r=>{for(const [key,value] of Object.entries({small:'ARCHIVED CHUNK · '+r.domain,h2:r.product+' / '+(r.version??'version unknown'),p:r.citation.quote,footer:r.citation.url+' · '+r.citation.id}))document.querySelector(key).textContent=value},row);
 save(row.screenshot,await page.screenshot({fullPage:true}));
 }
}finally{await browser.close()}
const summary=Object.fromEntries(['bm25','eg2','hybrid'].map(k=>[k,Object.fromEntries(['recall','ndcg','reciprocalRank'].map(m=>[m,rows.reduce((s,r)=>s+r[k].metrics[m],0)/rows.length]))]));
save('manifest.json',JSON.stringify({scope:'Known-item lexical proxies derived from first six words. Rendered excerpts only. Snapshot digest scoped to sample.',profile:lines[1],sql,pins,tokenizer,inputs,summary,files,docs:docs.map(({text,...d},i)=>({...d,shortened:docsText[i]!=='title: none | text: '+text})),revision:manifest.revision,trainingEligible:false,canonicalAuthority:false},null,2));
console.log({domains:new Set(rows.map(r=>r.domain)).size,queries:rows.length,summary,hash:files['manifest.json']});
