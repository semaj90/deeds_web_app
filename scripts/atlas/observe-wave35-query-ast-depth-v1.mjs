import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { extname } from 'node:path';
import { REPO_ROOT } from './connection-config.mjs';
import { readContainedSourceBytesV1 } from './lib/eg2-write-authority-guard-v1.mjs';
import { bindMixedStructuralObservationV1 } from './lib/mixed-structural-observation-v1.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
const raw=readFileSync('.tmp/review/wave35-structural-corpus-v1.json');
const cohort=JSON.parse(raw.toString().replace(/^\uFEFF/,''));
if(cohort.rows.length!==2048 || sha(JSON.stringify(cohort.rows))!==cohort.rowsSha256) throw Error('COHORT_SCOPE');
const langs={'.ts':'typescript','.tsx':'tsx','.js':'javascript','.mjs':'javascript','.py':'python','.go':'go','.rs':'rust'};
const cache=new Map(), rows=[];
const counts=new Map(), selected=[];
for(const m of cohort.rows) {
  if(!langs[extname(m.sourceRef).toLowerCase()] || (counts.get(m.sourceRef)??0)>=2) continue;
  counts.set(m.sourceRef,(counts.get(m.sourceRef)??0)+1);
  selected.push(m);
  if(selected.length===64) break;
}
for(const m of selected) {
  const bytes=readContainedSourceBytesV1(REPO_ROOT,m.sourceRef);
  if('sha256:'+sha(bytes)!==m.sourceRevision || sha(bytes.subarray(m.byteStart,m.byteEnd))!==m.contentSha256)
    throw Error('SOURCE_DRIFT');
  let observation=null, reason=null, nestedDeclarations=[];
  const language=langs[extname(m.sourceRef).toLowerCase()];
  if(!language || bytes.length>50000) reason='LANGUAGE_OR_SIZE_UNSUPPORTED';
  else {
    const key=JSON.stringify([m.sourceRef,m.sourceRevision,m.workspaceRevision]);
    if(!cache.has(key)) {
      const res=await fetch('http://127.0.0.1:8095/ast/chunk',{method:'POST',
        headers:{'content-type':'application/json'},signal:AbortSignal.timeout(15000),
        body:JSON.stringify({source:new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes),
          language,filePath:m.sourceRef,sourceRef:m.sourceRef,sourceRevision:m.sourceRevision,
          workspaceRevision:m.workspaceRevision})});
      if(!res.ok) throw Error('AST_HTTP_'+res.status);
      cache.set(key,await res.json());
    }
    const binding=bindMixedStructuralObservationV1({...m,sourceBytes:bytes},cache.get(key));
    const candidates=binding.graphObservation.nodes.filter(n=>!n.contextOnly &&
      ['class','interface','method','function','struct','enum','trait'].includes(n.node_type) &&
      n.depth>0 && n.depth<=128 && n.byte_start<=m.byteStart && n.byte_end>=m.byteEnd);
    nestedDeclarations=binding.graphObservation.nodes.filter(n=>!n.contextOnly &&
      ['class','interface','method','function','struct','enum','trait'].includes(n.node_type) &&
      n.depth>0 && n.depth<=128 && n.byte_start>=m.byteStart && n.byte_end<=m.byteEnd)
      .map(n=>({depth:n.depth,nodeType:n.node_type,startByte:n.byte_start,endByte:n.byte_end,
        spanSha256:sha(bytes.subarray(n.byte_start,n.byte_end))}));
    candidates.sort((a,b)=>b.depth-a.depth);
    if(!candidates.length) reason='NO_ENCLOSING_DECLARATION';
    else {
      const n=candidates[0];
      observation={depth:n.depth,value:Math.min(1,n.depth/16),nodeType:n.node_type,
        startByte:n.byte_start,endByte:n.byte_end,spanSha256:sha(bytes.subarray(n.byte_start,n.byte_end)),
        producer:binding.extractor,observationChecksum:binding.observationChecksum,
        normalization:'min-one-parser-depth-div-16-v1'};
    }
  }
  rows.push({canonicalId:m.canonicalId,sourceRef:m.sourceRef,sourceRevision:m.sourceRevision,
    workspaceRevision:m.workspaceRevision,startByte:m.byteStart,endByte:m.byteEnd,
    contentSha256:m.contentSha256,observation,nestedDeclarations,reason});
}
const report={schema:'atlas.wave35.query-ast-depth.v1',cohortSha256:sha(raw),rows,
  canonicalAuthority:false,productionAdmission:false,trainingEligible:false,writesPerformed:false};
writeFileSync('.tmp/review/wave35-code-ast-depth-v3.json',JSON.stringify(report,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({rows:rows.length,parsedFiles:cache.size,depthObserved:rows.filter(r=>r.observation).length}));
