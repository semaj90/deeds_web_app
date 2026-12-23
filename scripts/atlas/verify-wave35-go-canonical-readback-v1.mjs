import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { REPO_ROOT } from './connection-config.mjs';
import { readContainedSourceBytesV1 } from './lib/eg2-write-authority-guard-v1.mjs';
const sha = b => createHash('sha256').update(b).digest('hex');
const read = p => readFileSync('.tmp/review/'+p);
const raw=read('wave35-go-canonical-readback-v4.json'), r=JSON.parse(raw);
const scopeBytes=read('wave35-go-canonical-readback-v3.json'), scope=JSON.parse(scopeBytes);
const priorBytes=read('wave35-go-authenticated-probe-v23.json'), prior=JSON.parse(priorBytes);
const registryBytes=read('eg2-turbo8-serving-registry-audit-20261221-v1.json');
if(r.sourceScopeReceiptSha256!==sha(scopeBytes) || r.priorSha256!==sha(priorBytes) ||
   r.registrySha256!==sha(registryBytes) || prior.sourceReceiptSha256!==sha(registryBytes) ||
   r.workspaceId!==prior.workspaceId || r.workspaceRevision!==prior.workspaceRevision ||
   r.projectionRevision!==prior.projectionRevision || !/^sha256:[a-f0-9]{64}$/.test(r.queryVectorSha256) ||
   r.writesPerformed!==false || r.canonicalAuthority!==false || r.productionAdmission!==false ||
   r.results.length!==3) throw Error('RECEIPT_BINDING');
const seen=new Set();
for(const row of r.results) {
  if(seen.has(row.chunkId) || !scope.results.some(s=>s.chunkId===row.chunkId &&
     s.packetKey===row.packetKey && s.sourceRef===row.sourceRef && s.sourceRevision===row.sourceRevision) ||
     row.pgMatches!==1 || !row.pgIdentityMatched || !row.checks ||
     Object.values(row.checks).some(v=>v!==true) ||
     'sha256:'+sha(readContainedSourceBytesV1(REPO_ROOT,row.sourceRef))!==row.sourceRevision)
    throw Error('CANDIDATE_BINDING');
  seen.add(row.chunkId);
}
const result={schema:'atlas.wave35.go-canonical-readback-verification.v1',receiptSha256:sha(raw),
  candidates:seen.size,sourceBytesVerified:seen.size,pgIdentityMatches:seen.size,
  workspaceScope:'SOURCE_BINDING_AT_REQUESTED_REVISION',storedChunkWorkspaceRewritten:false,
  canonicalAuthority:false,productionAdmission:false,trainingEligible:false,writesPerformed:false};
writeFileSync('.tmp/review/wave35-go-canonical-verification-v1.json',JSON.stringify(result,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify(result));
