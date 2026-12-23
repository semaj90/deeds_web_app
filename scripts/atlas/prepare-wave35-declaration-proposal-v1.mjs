import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { extname } from 'node:path';
import { REPO_ROOT } from './connection-config.mjs';
import { readContainedSourceBytesV1 } from './lib/eg2-write-authority-guard-v1.mjs';
import { bindMixedStructuralObservationV1 } from './lib/mixed-structural-observation-v1.mjs';
import { buildBm25CorpusReferenceV1, scoreBm25QueryV1 } from './sparse/lib/bm25-corpus-reference-v1.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
const read=p=>JSON.parse(readFileSync(p,'utf8').replace(/^\uFEFF/,''));
const prior=read('.tmp/review/wave35-code-ast-depth-v3.json');
const obs=read('.tmp/review/wave35-triage-cohort-observations-v1.json');
const board=read('.tmp/review/wave35-current-program-v2.json');
const task=board.tasks.find(t=>t.taskKey===obs.taskKey);
if(!task || sha(task.text)!==obs.querySha256) throw Error('QUERY_BINDING');
const rows=[], seen=new Set(), cache=new Map();
const langs={'.ts':'typescript','.tsx':'tsx','.js':'javascript','.mjs':'javascript','.py':'python','.go':'go','.rs':'rust'};
for(const r of prior.rows) {
  if(!r.nestedDeclarations.length) continue;
  const bytes=readContainedSourceBytesV1(REPO_ROOT,r.sourceRef);
  if('sha256:'+sha(bytes)!==r.sourceRevision) throw Error('SOURCE_DRIFT');
  if(!cache.has(r.sourceRef)) {
    const response=await fetch('http://127.0.0.1:8095/ast/chunk',{method:'POST',headers:{'content-type':'application/json'},
      signal:AbortSignal.timeout(15000),body:JSON.stringify({source:new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes),
      language:langs[extname(r.sourceRef).toLowerCase()],filePath:r.sourceRef,sourceRef:r.sourceRef,
      sourceRevision:r.sourceRevision,workspaceRevision:r.workspaceRevision})});
    if(!response.ok) throw Error('AST_HTTP_'+response.status);
    cache.set(r.sourceRef,await response.json());
  }
  const forSpan=(start,end)=>bindMixedStructuralObservationV1({sourceRef:r.sourceRef,sourceRevision:r.sourceRevision,
    workspaceRevision:r.workspaceRevision,sourceBytes:bytes,byteStart:start,byteEnd:end},cache.get(r.sourceRef));
  for(const n of r.nestedDeclarations) {
    const key=JSON.stringify([r.sourceRef,r.sourceRevision,n.startByte,n.endByte]);
    if(seen.has(key)) continue;
    const text=bytes.subarray(n.startByte,n.endByte);
    if(sha(text)!==n.spanSha256) throw Error('SPAN_DRIFT');
    const binding=forSpan(n.startByte,n.endByte);
    if(!binding.graphObservation.nodes.some(x=>!x.contextOnly && x.node_type===n.nodeType &&
       x.byte_start===n.startByte && x.byte_end===n.endByte && x.depth===n.depth)) throw Error('AST_DRIFT');
    seen.add(key);
    rows.push({canonicalId:'proposal:'+sha(key),sourceRef:r.sourceRef,sourceRevision:r.sourceRevision,
      workspaceRevision:r.workspaceRevision,byteStart:n.startByte,byteEnd:n.endByte,text:new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(text),
      contentSha256:sha(text),treeDiagnostic:binding.graphObservation,extractor:binding.extractor,
      observationChecksum:binding.observationChecksum,parentCandidateId:r.canonicalId});
    if(rows.length===32) break;
  }
  if(rows.length===32) break;
}
if(rows.length<2) throw Error('INSUFFICIENT_DECLARATIONS');
const corpus=buildBm25CorpusReferenceV1(rows.map((r,ordinal)=>({candidateId:r.canonicalId,sourceRef:r.sourceRef,sourceRevision:r.sourceRevision,workspaceRevision:r.workspaceRevision,ordinal,byteStart:r.byteStart,byteEnd:r.byteEnd,text:r.text,contentSha256:r.contentSha256,sourceBytes:readContainedSourceBytesV1(REPO_ROOT,r.sourceRef)})));
const scores=new Map(scoreBm25QueryV1(corpus,task.text).scores.map(r=>[r.candidateId,r.score]));
for(const r of rows) { if(!scores.has(r.canonicalId)) throw Error('BM25_JOIN'); r.bm25CsrScore=scores.get(r.canonicalId); }
const report={schema:'atlas.wave35.declaration-proposal.v1',query:task.text,querySha256:sha(task.text),
  priorSha256:sha(readFileSync('.tmp/review/wave35-code-ast-depth-v3.json')),rows,
  canonicalAuthority:false,productionAdmission:false,trainingEligible:false};
writeFileSync('.tmp/review/wave35-declaration-proposal-v1.json',JSON.stringify(report,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({rows:rows.length,files:cache.size}));
