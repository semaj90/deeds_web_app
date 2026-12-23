import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { buildContextManifestV2 } from '../../sveltekit-frontend/src/lib/server/atlas/graph/context-manifest-v2.js';
import { REPO_ROOT } from './connection-config.mjs';
import { readContainedSourceBytesV1 } from './lib/eg2-write-authority-guard-v1.mjs';
const sha=(b: string|Buffer)=>createHash('sha256').update(b).digest('hex');
const contextBytes=readFileSync('.tmp/review/wave35-go-ace-context-v3.json');
const answerBytes=readFileSync('.tmp/review/wave35-go-ace-answer-v2.json');
const ctx=JSON.parse(contextBytes.toString()), result=JSON.parse(answerBytes.toString());
const chunkBytes=readFileSync('.tmp/review/wave35-go-chunk-spans-v1.json');
const chunks=JSON.parse(chunkBytes.toString());
if(result.contextSha256!==sha(contextBytes) || result.manifestChecksum!==ctx.manifest.identityChecksum ||
   ctx.chunkSpansSha256!==sha(chunkBytes) || chunks.results.length!==ctx.evidence.length ||
   buildContextManifestV2(ctx.manifest.v1,ctx.manifest.identityInput).identityChecksum!==result.manifestChecksum ||
   result.promptTokens!==ctx.measured.tokens || result.promptTokens>4096 ||
   result.finishReason!=='stop' || result.executionAuthorized!==false || result.writesPerformed!==false)
  throw Error('CONTEXT_OR_RESULT_BINDING');
const refs=new Set<string>();
for(const e of ctx.evidence) {
  const bytes=readContainedSourceBytesV1(REPO_ROOT,e.sourceRef);
  const span=bytes.subarray(e.startByte,e.endByte);
  const chunk=chunks.results.find((c: any)=>c.chunkId===e.chunkId && c.packetKey===e.packetKey);
  if('sha256:'+sha(bytes)!==e.sourceRevision ||
     !chunk || chunk.descriptor.startByte!==e.startByte || chunk.descriptor.endByte!==e.endByte ||
     chunk.chunkTextSha256!==sha(span) ||
     e.ref!=='evidence:'+sha(JSON.stringify([e.chunkId,e.sourceRevision,e.startByte,e.endByte,sha(span)])))
    throw Error('SOURCE_SPAN_BINDING');
  refs.add(e.ref);
}
const a=result.answer;
if(!a || typeof a.answer!=='string' || !a.answer.trim() || typeof a.abstain!=='boolean' ||
   !Array.isArray(a.evidenceRefs) || a.evidenceRefs.some((r:string)=>!refs.has(r)) ||
   (!a.abstain && !a.evidenceRefs.length)) throw Error('ANSWER_SCHEMA');
const report={schema:'atlas.wave35.go-ace-answer-readback.v1',contextSha256:sha(contextBytes),
  answerSha256:sha(answerBytes),sourceSpansVerified:refs.size,promptTokens:result.promptTokens,
  disposition:a.abstain?'VERIFIED_ABSTENTION':'CITATIONS_STRUCTURALLY_VALID',
  semanticCorrectnessReviewed:false,executionAuthorized:false,canonicalAuthority:false,
  productionAdmission:false,trainingEligible:false,writesPerformed:false};
writeFileSync('.tmp/review/wave35-go-ace-answer-readback-v2.json',JSON.stringify(report,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify(report));
