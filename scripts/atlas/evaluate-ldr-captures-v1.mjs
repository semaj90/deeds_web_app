import {execFileSync} from 'node:child_process';
import {readFileSync,writeFileSync} from 'node:fs';
import {sha256} from './webgpu-spec-index-v1.mjs';
import {mkdirSync} from 'node:fs';
const out=process.argv[2];
execFileSync('py',['-3.13','scripts/docs-atlas/evaluate-ldr-captures-v1.py'],{stdio:'inherit'});
mkdirSync(out,{recursive:false});
function save(name,obj){writeFileSync(out+'/'+name,JSON.stringify(obj),{flag:'wx'})}
const rows=["63c2fbd5-49da-4c88-a238-e61cac106200","7cd3c326-d268-4ead-bab5-4687ad692ca3"].flatMap(id=>readFileSync('docs/.okf/ldr/derived/'+id+'/chunks.jsonl','utf8').trim().split('\n').map(line=>JSON.parse(line).chunk));
const unique=[...new Map(rows.map(c=>[c.chunk_checksum,c])).values()];
const queries=[
 ['beautifulsoup-docs','navigate child elements in a parse tree'],
 ['beautifulsoup-docs','extract links and attributes from HTML'],
 ['firecrawl-scrape-api','scrape a URL as markdown with a timeout'],
 ['firecrawl-scrape-api','capture a full page screenshot'],
 ['ldr-api-quickstart','list the history of completed investigations'],
 ['ldr-api-quickstart','authenticate before starting a research request'],
 ['ldr-mcp-server','deploy the research MCP server with Docker'],
 ['ldr-mcp-server','troubleshoot connecting a research tool to Claude']
];
async function api(port,path,body){
 const res=await fetch('http://127.0.0.1:'+port+path,{signal:AbortSignal.timeout(90000),...(body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})});
 if(!res.ok)throw Error(path+' '+res.status+' '+(await res.text()).slice(0,120));return res.json();
}
const health=await api(8094,'/health');
if(health.provider_mode!=='cpu'||health.artifact_manifest_sha256!=='ddb234314f18df88f8997f1d252e2b673c14a9ced053b601af23319ea49ee996')throw Error('CPU_PIN');
const pins={expected_artifact_manifest_sha256:health.artifact_manifest_sha256,expected_instance_id:health.instance_id,expected_worker_source_sha256:health.worker_source_sha256};
if(health.worker_source_sha256!=='7d7a1006ac9d145644449c50a7838ea311a79834e6fdcad782d46008b073f848'||!health.instance_id)throw Error('WORKER');
const tokenizer='4d777ef5bdc1aa36227abdfb77c3e49e7b9c892d16e1b6bda41c393504828be4';
const inputs=[];
async function embed(texts){
 const result=[];
 for(let i=0;i<texts.length;i+=4){
 const batch=texts.slice(i,i+4);
 const x=await api(8094,'/embed',{texts:batch,dims:[768],reject_over_context:true,...pins});
 if(x.execution_providers.join()!=='CPUExecutionProvider'||x.input_sha256.some((h,j)=>h!==sha256(batch[j]).slice(7))||x.input_sha256.length!==batch.length||x.embeddings['768'].length!==batch.length)throw Error('BINDING');
 if(!tokenizer||x.tokenizer_sha256!==tokenizer||x.model_id!==health.model_id||x.truncated_count!==0||x.count!==batch.length||Object.entries(pins).some(([k,v])=>x[k.slice(9)]!==v))throw Error('EMBED_DRIFT');
 const vectors=x.embeddings['768']??x.embeddings;
 for(const v of vectors){
 const n=Math.hypot(...v);
 if(v.length!==768||!Number.isFinite(n)||Math.abs(n-1)>0.001)throw Error('VECTOR');
 result.push(v.map(t=>t/n));
 }
 inputs.push(...batch.map(sha256));
 }
 return result;
}

async function classify(){
 const lookups=new Map(),observations=[];
 for(const c of rows){
  const sourceRevision='sha256:'+c.chunk_checksum;
  const x=await api(8095,'/classify',{text:c.text,sourceRef:c.chunk_id,sourceRevision,runModelChallenger:false});
  if(x.sourceRef!==c.chunk_id||x.sourceRevision!==sourceRevision||x.writesPerformed!==false||x.canonicalAuthority!==false)throw Error('CLASSIFIER');
  const term=x.atlasdomCandidate;
  if(term&&!lookups.has(term)){
   const y=await api(8095,'/oak/lookup',{entity_id:term});
   if(y.entityId!==term||y.canonicalAuthority!==false)throw Error('OAK');
   lookups.set(term,y);
  }
  observations.push({id:c.chunk_id,sourceRevision,domain:x.domain,producer:x.producerRevision,admission:x.ontologyAdmission,lookup:lookups.get(term)??null});
 }
 save('observations.json',observations);console.log('classified',observations.length);
}
async function score(){
 const texts=unique.map(c=>'title: none | text: '+c.text);
 for(let i=0;i<texts.length;i+=4){
  const counts=(await api(8094,'/tokenize',{texts:texts.slice(i,i+4)})).token_counts;
  counts.forEach((n,j)=>{if(n>512)texts[i+j]=Array.from(texts[i+j]).slice(0,Math.floor(420*Array.from(texts[i+j]).length/n)).join('')});
 }
 const qv=await embed(queries.map(([,q])=>'task: search result | query: '+q));
 const scores=queries.map(()=>[]);
 for(let i=0;i<texts.length;i+=4){
  const vectors=await embed(texts.slice(i,i+4));
  qv.forEach((q,j)=>scores[j].push(...vectors.map(v=>v.reduce((sum,x,k)=>sum+x*q[k],0))));
  if(i%80===0)console.log(i);
 }
 save('scores.json',{queries,scores,pins,tokenizer,model:health.model_id,inputs,docs:unique.map((c,i)=>({hash:c.chunk_checksum,bytes:Buffer.byteLength(texts[i].slice(20)),shortened:texts[i]!=='title: none | text: '+c.text}))});
}
await Promise.all([score(),classify()]);
