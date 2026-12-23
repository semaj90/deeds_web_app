import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {extname} from 'node:path';
import {REPO_ROOT} from './connection-config.mjs';
import {readContainedSourceBytesV1} from './lib/eg2-write-authority-guard-v1.mjs';
import {bindMixedStructuralObservationV1} from './lib/mixed-structural-observation-v1.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
const raw=readFileSync('.tmp/review/wave35-declaration-proposal-v1.json');
const p=JSON.parse(raw), f=JSON.parse(readFileSync('.tmp/review/wave35-declaration-feature-projection-v1.json','utf8'));
if(f.proposalSha256!==sha(raw)||p.querySha256!==sha(p.query)||f.observations.length!==p.rows.length) throw Error('RECEIPT_BINDING');
const langs={'.ts':'typescript','.tsx':'tsx','.js':'javascript','.mjs':'javascript','.py':'python','.go':'go','.rs':'rust'}, cache=new Map();
for(const [i,r] of p.rows.entries()) {
  const o=f.observations[i], bytes=readContainedSourceBytesV1(REPO_ROOT,r.sourceRef), span=bytes.subarray(r.byteStart,r.byteEnd);
  if('sha256:'+sha(bytes)!==r.sourceRevision||sha(span)!==r.contentSha256||!span.equals(Buffer.from(r.text))||
     o.proposalId!==r.canonicalId||o.sourceRevision!==r.sourceRevision||o.workspaceRevision!==r.workspaceRevision||
     o.startByte!==r.byteStart||o.endByte!==r.byteEnd||o.contentSha256!==r.contentSha256) throw Error('SOURCE_BINDING');
  if(!cache.has(r.sourceRef)) {
    const response=await fetch('http://127.0.0.1:8095/ast/chunk',{method:'POST',headers:{'content-type':'application/json'},
      signal:AbortSignal.timeout(15000),body:JSON.stringify({source:new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes),
      language:langs[extname(r.sourceRef).toLowerCase()],filePath:r.sourceRef,sourceRef:r.sourceRef,
      sourceRevision:r.sourceRevision,workspaceRevision:r.workspaceRevision})});
    if(!response.ok) throw Error('AST_HTTP');
    cache.set(r.sourceRef,await response.json());
  }
  const binding=bindMixedStructuralObservationV1({...r,sourceBytes:bytes},cache.get(r.sourceRef));
  const depths=binding.graphObservation.nodes.filter(n=>!n.contextOnly&&
    ['class','interface','method','function','struct','enum','trait'].includes(n.node_type)&&n.depth>0&&n.depth<=128&&
    n.byte_start<=r.byteStart&&n.byte_end>=r.byteEnd).map(n=>n.depth);
  if(!depths.length||!(o.maskU16 & (1<<11))||Math.abs(o.depthValue-Math.min(1,Math.max(...depths)/16))>1e-9||
     binding.observationChecksum!==r.observationChecksum) throw Error('DEPTH_BINDING');
}
const receipt={schema:'atlas.wave35.declaration-readback.v1',proposalSha256:sha(raw),
  projectionSha256:sha(readFileSync('.tmp/review/wave35-declaration-feature-projection-v1.json')),
  verifiedRows:p.rows.length,files:cache.size,depthVerified:p.rows.length,
  originalCandidatesModified:false,canonicalAuthority:false,productionAdmission:false,trainingEligible:false,writesPerformed:false};
writeFileSync('.tmp/review/wave35-declaration-readback-v1.json',JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify(receipt));
