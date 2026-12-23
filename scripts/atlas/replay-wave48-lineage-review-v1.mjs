import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { buildGovernedLineageWorkflowV1 } from './lib/wave48-lineage-review-graph-v1.mjs';

const sha=b=>createHash('sha256').update(b).digest('hex');
const read=p=>readFileSync(`.tmp/review/${p}`);
const payloadBytes=read('wave48-lineage-cas-payload-v2.json'), payload=JSON.parse(payloadBytes);
const nsBytes=read('wave48-execution-namespace-audit-v2.json');
const sourceCheck=execFileSync(process.execPath,['scripts/atlas/verify-wave48-chunk-identity-proposal-v1.mjs'],{encoding:'utf8',timeout:15000});
const payloadCheck=execFileSync(process.execPath,['scripts/atlas/verify-wave48-lineage-cas-payload-v1.mjs'],{encoding:'utf8',timeout:15000});
const namespaceCheck=execFileSync(process.execPath,['scripts/atlas/verify-wave48-execution-namespace-v1.mjs'],{encoding:'utf8',timeout:15000});
if (JSON.parse(payloadCheck).verifiedPackets!==8 || JSON.parse(sourceCheck).verifiedChunkIdentities!==313 ||
    JSON.parse(namespaceCheck).namespaceEvidenceComplete!==8 || sha(nsBytes)!==payload.historicalNamespaceEvidenceSha256)
  throw Error('READBACK_REQUIRED');
const proof=(bytes)=>({verified:true,receiptSha256:sha(bytes)});
let forbiddenCalls=0;
const forbidden=async()=>{ forbiddenCalls++; throw Error('READ_ONLY_REPLAY'); };
const {graph}=buildGovernedLineageWorkflowV1({
  discover:async()=>({payloadSha256:sha(payloadBytes),packets:payload.packets.map(p=>p.packetKey)}),
  verifySource:async()=>proof(sourceCheck),verifyStructure:async()=>proof(nsBytes),
  classify:async()=>({status:'CANONICAL_REBUILD_REQUIRED',reason:'NO_CANONICAL_CHUNK_ROWS'}),
  prepare:async()=>({mode:'PROPOSAL_ONLY',payloadSha256:sha(payloadBytes)}),
  independentValidate:async(p,digest)=>{
    if(p.payloadSha256!==sha(payloadBytes)) throw Error('PAYLOAD_DRIFT');
    return {...proof(payloadCheck),proposalDigest:digest};
  },resolveExecutionGrant:forbidden,executeScoped:forbidden,readback:forbidden,
  reconcileProjection:forbidden,replayRetrieval:forbidden
});
const config={configurable:{thread_id:'wave48-readonly-rebuild-review'}};
const state=await graph.invoke({request:{payloadSha256:sha(payloadBytes)}},config);
if(state.status!=='REBUILD_REVIEW_REQUIRED' || forbiddenCalls!==0) throw Error('UNEXPECTED_EXECUTION');
const receipt={schema:'atlas.wave48.lineage-review-replay.v1',payloadSha256:sha(payloadBytes),
  sourceReadback:JSON.parse(sourceCheck),payloadReadback:JSON.parse(payloadCheck),namespaceReadback:JSON.parse(namespaceCheck),
  graphDigest:state.digest,status:state.status,executionCalls:forbiddenCalls,liveDatabaseRechecked:false,
  canonicalWrites:false,productionAdmission:false,trainingEligible:false};
writeFileSync('.tmp/review/wave48-lineage-review-replay-v1.json',JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({status:state.status,executionCalls:forbiddenCalls,packets:8}));
