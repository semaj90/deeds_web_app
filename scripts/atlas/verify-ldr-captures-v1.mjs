import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,readdirSync} from 'node:fs';
import {sha256} from './webgpu-spec-index-v1.mjs';
const dir=process.argv[2];
const read=file=>JSON.parse(readFileSync(dir+'/'+file));
const plan=read('upserts.json'),metrics=read('evaluation.json'),tuples=read('tuples.json');
const byId=new Map(plan.rows.map(r=>[r.id,r]));
assert.equal(plan.execute,false);
assert.equal(byId.size,403);
assert.equal(new Set(plan.rows.map(p=>p.proposedPointId)).size,403);
const files=new Map();
for(const row of plan.rows){
 const {file,line,checksum}=row.origin;
 if(!files.has(file)){
  const b=readFileSync(file);
  assert.equal(sha256(b),checksum);
  files.set(file,b.toString().trim().split('\n').map(s=>JSON.parse(s).chunk));
 }
 const c=files.get(file)[line-1];
 assert.equal(c.chunk_id,row.id);
 assert.equal(c.source_revision,row.sourceRevision);
 assert.equal(sha256(c.text),'sha256:'+row.chunkChecksum);
 assert.equal(Buffer.byteLength(c.text),row.endByte-row.startByte);
 if(row.tupleId){
  const t=tuples.find(x=>x.tuple.tupleId===row.tupleId).tuple;
  assert.equal(t.surfaceText,c.text);
  assert.equal(t.provenance.sourceRevision,row.normalizedRevision);
  assert.deepEqual([t.evidenceSpan.start,t.evidenceSpan.end],[row.startByte,row.endByte]);
 }
}
function verify(packet){
 assert.equal(packet.snapshot,metrics.snapshot);
 assert.equal(packet.trainingEligible,false);
 assert.equal(packet.authority,'PROPOSAL_ONLY');
 assert.equal(packet.context.chunks.length,packet.selected.length);
 for(const [i,c] of packet.context.chunks.entries()){
  const row=byId.get(packet.selected[i]);
  assert(!metrics.excluded.includes(row.id)&&!row.benchmarkOnly.shortened);
  assert.equal(row.id,c.chunk_id);
  assert.equal(c.source_url,row.sourceRef);
  assert.equal(c.source_revision,row.sourceRevision);
  assert.equal(sha256(c.text),'sha256:'+row.chunkChecksum);
  assert.equal(packet.evidence[i].tupleId,row.tupleId);
 }
}
const tampered=read('ace-0.json');
tampered.context.chunks[0].text+=' forged';
assert.throws(()=>verify(tampered),assert.AssertionError);
const props=await fetch('http://127.0.0.1:8090/props',{signal:AbortSignal.timeout(5000)}).then(r=>r.json());
assert.match(props.model_path,/ornith[-_]1[._]5-9b/i);
const counts=[];
for(let i=0;i<8;i++){
 const file='ace-'+i+'.json',packet=read(file);
 verify(packet);
 const content=readFileSync(dir+'/'+file,'utf8');
 const response=await fetch('http://127.0.0.1:8090/tokenize',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({content,add_special:true}),signal:AbortSignal.timeout(10000)});
 assert(response.ok);
 const {tokens}=await response.json();
 assert(Array.isArray(tokens)&&tokens.length>0&&tokens.length<=4096);
 counts.push(tokens.length);
}
const hashes=Object.fromEntries(readdirSync(dir).map(f=>[f,sha256(readFileSync(dir+'/'+f))]));
const result={counts,tokenizerModel:props.model_path,rows:byId.size,tuples:tuples.length,modifiedCitationRejected:true,hashes,canonicalAuthority:false,productionAdmission:false,trainingEligible:false};
writeFileSync(dir+'/readback.json',JSON.stringify(result,null,2),{flag:'wx'});
console.log('verified',byId.size,tuples.length,'modified citation rejected',counts);
