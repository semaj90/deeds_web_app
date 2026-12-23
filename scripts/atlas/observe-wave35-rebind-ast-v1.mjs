import { readFileSync, writeFileSync } from 'node:fs';
import { extname } from 'node:path';
import { createHash } from 'node:crypto';
import { REPO_ROOT } from './connection-config.mjs';
import { readContainedSourceBytesV1 } from './lib/eg2-write-authority-guard-v1.mjs';
import { bindMixedStructuralObservationV1 } from './lib/mixed-structural-observation-v1.mjs';
const sha = b => createHash('sha256').update(b).digest('hex');
const raw = readFileSync('.tmp/review/wave35-rebind-query-observations-v2.json');
const obs = JSON.parse(raw);
if (obs.observations.length !== 33) throw Error('SCOPE');
const languages = { '.ts':'typescript','.tsx':'tsx','.js':'javascript','.mjs':'javascript','.py':'python','.go':'go','.rs':'rust' };
const cache = new Map(), results = [];
for (const o of obs.observations) {
  const bytes = readContainedSourceBytesV1(REPO_ROOT,o.sourceRef);
  if ('sha256:' + sha(bytes) !== o.sourceRevision ||
      sha(bytes.subarray(o.startByte,o.endByte)) !== o.contentSha256) throw Error('SOURCE_DRIFT');
  const language = languages[extname(o.sourceRef).toLowerCase()];
  let observation = null, graphObservation = null, reason = null;
  if (!language || bytes.length > 50000) reason = 'LANGUAGE_OR_SIZE_UNSUPPORTED';
  else {
    const key = JSON.stringify([o.sourceRef,o.sourceRevision,o.targetWorkspaceRevision]);
    if (!cache.has(key)) {
      const response = await fetch('http://127.0.0.1:8095/ast/chunk',{method:'POST',
        headers:{'content-type':'application/json'},signal:AbortSignal.timeout(15000),
        body:JSON.stringify({source:new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes),
          language,filePath:o.sourceRef,sourceRef:o.sourceRef,sourceRevision:o.sourceRevision,
          workspaceRevision:o.targetWorkspaceRevision})});
      if (!response.ok) throw Error('AST_HTTP_' + response.status);
      cache.set(key,await response.json());
    }
    const response = cache.get(key);
    if ((response.syntax_status && response.syntax_status !== 'CLEAN') ||
        response.scan_completeness !== 'COMPLETE' || response.error_tag) reason = 'AST_INCOMPLETE';
    else {
      const binding = bindMixedStructuralObservationV1({canonicalId:o.candidateId,sourceRef:o.sourceRef,
        sourceRevision:o.sourceRevision,workspaceRevision:o.targetWorkspaceRevision,sourceBytes:bytes,
        byteStart:o.startByte,byteEnd:o.endByte,contentSha256:o.contentSha256},response);
      graphObservation = binding.graphObservation;
      const nodes = binding.graphObservation.nodes.filter(n => !n.contextOnly &&
        ['class','interface','method','function','struct','enum','trait'].includes(n.node_type) &&
        n.depth > 0 && n.depth <= 128 && n.byte_start <= o.startByte && n.byte_end >= o.endByte)
        .sort((a,b)=>b.depth-a.depth);
      if (!nodes.length) reason = 'NO_ENCLOSING_DECLARATION';
      else {
        const n = nodes[0];
        observation = {depth:n.depth,value:Math.min(1,n.depth/16),nodeType:n.node_type,
          startByte:n.byte_start,endByte:n.byte_end,spanSha256:sha(bytes.subarray(n.byte_start,n.byte_end)),
          producer:binding.extractor,observationChecksum:binding.observationChecksum,
          normalization:'min-one-parser-depth-div-16-v1'};
      }
    }
  }
  results.push({candidateId:o.candidateId,sourceRevision:o.sourceRevision,workspaceRevision:o.targetWorkspaceRevision,
    sourceRef:o.sourceRef,observation,graphObservation,reason});
}
const report = {schema:'atlas.wave35.rebind-ast.v1',inputSha256:sha(raw),results,
  canonicalAuthority:false,productionAdmission:false,writesPerformed:false};
writeFileSync('.tmp/review/wave35-rebind-ast-v2.json',JSON.stringify(report,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({rows:results.length,depthObserved:results.filter(r=>r.observation).length,filesParsed:cache.size}));
