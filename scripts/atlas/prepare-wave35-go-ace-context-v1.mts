import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { buildContextManifestV2 } from '../../sveltekit-frontend/src/lib/server/atlas/graph/context-manifest-v2.js';
import { buildPromptPlanV1 } from '../../sveltekit-frontend/src/lib/server/atlas/prefill/prompt-plan-v1.js';
import { canonicalSha256V1 } from '../../sveltekit-frontend/src/lib/server/atlas/prefill/canonical-hash-v1.js';
import { readSerializedChatTokensV1 } from '../../sveltekit-frontend/src/lib/server/atlas/context/serialized-chat-token-readback-v1.js';
import { REPO_ROOT } from './connection-config.mjs';
import { readContainedSourceBytesV1 } from './lib/eg2-write-authority-guard-v1.mjs';

const sha = (b: string | Buffer) => createHash('sha256').update(b).digest('hex');
const read = (p: string) => readFileSync('.tmp/review/'+p);
const receiptBytes=read('wave35-go-canonical-readback-v4.json');
const receipt=JSON.parse(receiptBytes.toString());
const verification=JSON.parse(read('wave35-go-canonical-verification-v1.json').toString());
const chunkBytes=read('wave35-go-chunk-spans-v1.json'), chunks=JSON.parse(chunkBytes.toString());
if(verification.receiptSha256!==sha(receiptBytes) || verification.candidates!==3 ||
   chunks.inputSha256!==sha(receiptBytes) || receipt.results.length!==3 || receipt.writesPerformed!==false) throw Error('RECEIPT_BINDING');
const evidence=receipt.results.map((r: any, ordinal: number)=>{
  const bytes=readContainedSourceBytesV1(REPO_ROOT,r.sourceRef);
  if(!r.pgIdentityMatched || 'sha256:'+sha(bytes)!==r.sourceRevision) throw Error('SOURCE_DRIFT');
  const chunk=chunks.results.find((c: any)=>c.chunkId===r.chunkId && c.packetKey===r.packetKey);
  if(!chunk || chunk.descriptor.chunkRecipeRevision!=='exact_raw_bytes_v1') throw Error('EXACT_CHUNK_REQUIRED');
  const {startByte,endByte}=chunk.descriptor;
  const excerpt=new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(startByte,endByte));
  if(!excerpt || sha(excerpt)!==chunk.chunkTextSha256 || Buffer.byteLength(excerpt)>2000) throw Error('EXCERPT_SPAN');
  const ref='evidence:'+sha(JSON.stringify([r.chunkId,r.sourceRevision,startByte,endByte,sha(excerpt)]));
  return {ordinal,chunkId:r.chunkId,packetKey:r.packetKey,sourceRef:r.sourceRef,
    sourceRevision:r.sourceRevision,startByte,endByte,excerpt,ref};
});
const bindings=evidence.map((e: any)=>({sourceRef:e.sourceRef,sourceRevision:e.sourceRevision}))
  .sort((a: any,b: any)=>a.sourceRef.localeCompare(b.sourceRef));
const query='Where is MRL512 projection admission validated?';
const manifest=buildContextManifestV2({schema:'atlas.context-manifest.v1',requestId:'wave35-go-ace-diagnostic',
  snapshotId:sha(receiptBytes),graphRevision:null,query,candidateBucket:8,candidateCount:evidence.length,
  tokenBudget:4096,selectedNodeKeys:evidence.map((e: any)=>e.chunkId),evidenceRefs:evidence.map((e: any)=>e.ref),
  producerRevision:'wave35-go-ace-diagnostic-v1'}, {
  selectedOrdinalSetChecksum:sha(JSON.stringify(evidence.map((e: any)=>e.ordinal))),
  orderedSelectionChecksum:sha(JSON.stringify(evidence.map((e: any)=>[e.ordinal,e.chunkId,e.ref]))),
  ordinalMapChecksum:sha(JSON.stringify(evidence.map((e: any)=>[e.ordinal,e.chunkId]))),
  retrievalPolicyRevision:'diagnostic-go-source-bound-v1',acePlaybookRevision:'wave35-go-ace-diagnostic-v1',
  workspaceRevision:receipt.workspaceRevision,
  evidenceRevisions:{sourceRevision:null,representationRevision:null,featureRevision:null,
    ontologyRevision:null,modelRevision:'ornith-1.5-9b',promptTemplateRevision:'wave35-go-ace-diagnostic-v1'},
  sourceRevisionBindings:bindings,sourceRevisionBindingsChecksum:canonicalSha256V1({
    schema:'atlas.context-manifest-source-revision-bindings.v1',bindings})
});
const content=JSON.stringify({instruction:'Answer using only the selected source excerpts. Cite evidence refs. Abstain if insufficient.',
  query,manifestChecksum:manifest.identityChecksum,evidence});
const endpoint='http://127.0.0.1:8090';
const props=await (await fetch(endpoint+'/props',{signal:AbortSignal.timeout(5000)})).json() as any;
if(props.model_alias!=='ornith-1.5-9b' || !props.build_info) throw Error('MODEL_IDENTITY');
const measured=await readSerializedChatTokensV1({endpoint,modelId:props.model_alias,
  messages:[{role:'user',content}],timeoutMs:10000});
if(measured.tokens>4096) throw Error('TOKEN_BUDGET');
const plan=buildPromptPlanV1({requestId:manifest.v1.requestId,contextManifestChecksum:manifest.identityChecksum,
  tokenizerRevision:'runtime-props:'+sha(JSON.stringify([props.model_path,props.build_info,props.model_alias])),
  promptTemplateRevision:'wave35-go-ace-diagnostic-v1',instructionRevision:'wave35-go-ace-diagnostic-v1',
  segments:[{ordinal:0,kind:'EVIDENCE',packetKey:null,evidenceRefs:evidence.map((e: any)=>e.ref),
    contentChecksum:sha(content),tokenCount:measured.tokens}],maxInputTokens:4096});
const report={schema:'atlas.wave35.go-ace-context.v1',receiptSha256:sha(receiptBytes),chunkSpansSha256:sha(chunkBytes),manifest,plan,
  evidence: evidence.map(({excerpt: _excerpt,...e}: any)=>e),contentSha256:sha(content),measured,
  model:props.model_alias,workspaceAdmission:false,executionAuthorized:false,canonicalAuthority:false,
  productionAdmission:false,trainingEligible:false,writesPerformed:false};
writeFileSync('.tmp/review/wave35-go-ace-context-v3.json',JSON.stringify(report,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({candidates:evidence.length,tokens:measured.tokens,manifest:manifest.identityChecksum}));
