import { readFileSync,writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { simulatePacketRebindCasV1 as simulate } from './lib/wave35-packet-rebind-cas-simulation-v1.mjs';
const sha=b=>'sha256:'+createHash('sha256').update(b).digest('hex');
const input=readFileSync('.tmp/review/wave35-packet-rebind-review-v1.json');
const reviews=JSON.parse(input).reviews;
const results=reviews.map(r=>{
  const snapshot={packetKey:r.packetKey,sourceRef:r.sourceRef,sourceRevision:r.sourceRevision,
    expected:structuredClone(r.expected),target:structuredClone(r.target),members:structuredClone(r.members)};
  const before=JSON.stringify(snapshot), result=simulate(r,snapshot);
  let staleRejected=false,abortRejected=false;
  const stale=structuredClone(snapshot); stale.members.pop();
  try {simulate(r,stale);} catch {staleRejected=true;}
  try {simulate(r,snapshot,{failBeforeOutbox:true});} catch {abortRejected=true;}
  if(!staleRejected||!abortRejected||JSON.stringify(snapshot)!==before||
    result.next.members.length!==r.members.length || result.executionAllowed!==false) throw Error('SIMULATION_FAILED');
  return {packetKey:r.packetKey,members:r.members.length,staleRejected,abortRejected,
    inputUnchanged:true,outboxDraftChecksum:result.outboxDraft.checksum};
});
const report={schema:'atlas.wave35.packet-rebind-cas-simulation.v1',inputSha256:sha(input),results,
  mode:'IN_MEMORY_ONLY',requiredProducerRevision:'UNRESOLVED',writesPerformed:false,
  executionAllowed:false,productionAdmission:false,trainingEligible:false};
writeFileSync('.tmp/review/wave35-packet-rebind-cas-simulation-v1.json',JSON.stringify(report,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({packets:results.length,members:results.reduce((n,r)=>n+r.members,0),writesPerformed:false}));
