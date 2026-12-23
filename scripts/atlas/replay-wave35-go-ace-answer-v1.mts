import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { REPO_ROOT } from './connection-config.mjs';
import { readContainedSourceBytesV1 } from './lib/eg2-write-authority-guard-v1.mjs';
import { readSerializedChatTokensV1 } from '../../sveltekit-frontend/src/lib/server/atlas/context/serialized-chat-token-readback-v1.js';
const sha=(b: string|Buffer)=>createHash('sha256').update(b).digest('hex');
const output='.tmp/review/wave35-go-ace-answer-v2.json';
if(existsSync(output)) throw Error('OUTPUT_EXISTS');
const raw=readFileSync('.tmp/review/wave35-go-ace-context-v3.json');
const ctx=JSON.parse(raw.toString());
if(ctx.evidence.length!==3 || ctx.executionAuthorized || ctx.productionAdmission) throw Error('CONTEXT_SCOPE');
const evidence=ctx.evidence.map((e: any)=>{
  const bytes=readContainedSourceBytesV1(REPO_ROOT,e.sourceRef);
  if('sha256:'+sha(bytes)!==e.sourceRevision) throw Error('SOURCE_DRIFT');
  const excerpt=new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(e.startByte,e.endByte));
  if(e.ref!=='evidence:'+sha(JSON.stringify([e.chunkId,e.sourceRevision,e.startByte,e.endByte,sha(excerpt)])))
    throw Error('SPAN_BINDING');
  return {ordinal:e.ordinal,chunkId:e.chunkId,packetKey:e.packetKey,sourceRef:e.sourceRef,
    sourceRevision:e.sourceRevision,startByte:e.startByte,endByte:e.endByte,excerpt,ref:e.ref};
});
const content=JSON.stringify({instruction:'Answer using only the selected source excerpts. Cite evidence refs. Abstain if insufficient.',
  query:'Where is MRL512 projection admission validated?',manifestChecksum:ctx.manifest.identityChecksum,evidence});
if(sha(content)!==ctx.contentSha256) throw Error('PROMPT_DRIFT');
const endpoint='http://127.0.0.1:8090';
const props=await (await fetch(endpoint+'/props',{signal:AbortSignal.timeout(5000)})).json() as any;
const slots=await (await fetch(endpoint+'/slots',{signal:AbortSignal.timeout(5000)})).json() as any[];
if(props.model_alias!=='ornith-1.5-9b' || !props.build_info || !slots.length ||
   slots.some(s=>s.is_processing!==false)) throw Error('MODEL_OR_SLOT_UNQUALIFIED');
const measured=await readSerializedChatTokensV1({endpoint,modelId:props.model_alias,
  messages:[{role:'user',content}],timeoutMs:10000});
if(measured.tokens>4096 || measured.promptSha256!==ctx.measured.promptSha256 ||
   measured.tokenSha256!==ctx.measured.tokenSha256) throw Error('TOKENIZER_OR_BUDGET_CHANGED');
const schema={type:'object',additionalProperties:false,required:['answer','evidenceRefs','abstain'],
  properties:{answer:{type:'string'},evidenceRefs:{type:'array',items:{type:'string',enum:evidence.map((e: any)=>e.ref)},maxItems:3},
    abstain:{type:'boolean'}}};
const response=await fetch(endpoint+'/v1/chat/completions',{method:'POST',redirect:'error',
  signal:AbortSignal.timeout(90000),headers:{'content-type':'application/json'},body:JSON.stringify({
    model:props.model_alias,messages:[{role:'user',content}],max_tokens:768,temperature:0,stream:false,
    chat_template_kwargs:{enable_thinking:false},response_format:{type:'json_schema',
      json_schema:{name:'atlas_grounded_answer',strict:true,schema}}})});
if(!response.ok) throw Error('MODEL_HTTP_'+response.status);
const completion=await response.json() as any, choice=completion.choices?.[0];
let answer: any=null;
try { answer=JSON.parse(choice?.message?.content); } catch {}
const refs=new Set(evidence.map((e: any)=>e.ref));
const valid=choice?.finish_reason==='stop' && typeof answer?.answer==='string' && !!answer.answer.trim() &&
  typeof answer.abstain==='boolean' && Array.isArray(answer.evidenceRefs) &&
  answer.evidenceRefs.every((r: string)=>refs.has(r)) && (answer.abstain || answer.evidenceRefs.length>0);
const receipt={schema:'atlas.wave35.go-ace-answer.v1',contextSha256:sha(raw),manifestChecksum:ctx.manifest.identityChecksum,
  status:valid?(answer.abstain?'ABSTAINED_INSUFFICIENT_EVIDENCE':'STRUCTURALLY_GROUNDED_PROPOSAL'):'VALIDATION_FAILED',answer:valid?answer:null,
  model:props.model_alias,build:props.build_info,finishReason:choice?.finish_reason??null,usage:completion.usage??null,
  promptTokens:measured.tokens,modelCalls:1,semanticReviewRequired:true,executionAuthorized:false,
  canonicalAuthority:false,productionAdmission:false,trainingEligible:false,writesPerformed:false};
writeFileSync(output,JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({status:receipt.status,promptTokens:measured.tokens,finishReason:receipt.finishReason}));
if(!valid) process.exitCode=1;
