import { createHash } from 'node:crypto';
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { buildContextManifestV2 } from '../../sveltekit-frontend/src/lib/server/atlas/graph/context-manifest-v2.js';
import { buildPromptPlanV1 } from '../../sveltekit-frontend/src/lib/server/atlas/prefill/prompt-plan-v1.js';
import { canonicalSha256V1 } from '../../sveltekit-frontend/src/lib/server/atlas/prefill/canonical-hash-v1.js';
import { readSerializedChatTokensV1 } from '../../sveltekit-frontend/src/lib/server/atlas/context/serialized-chat-token-readback-v1.js';
import { verifyTop10 } from './verify-top10-source-spans-v1.mjs';

const sha = (v: string | Buffer) => createHash('sha256').update(v).digest('hex');
const input = readFileSync('.tmp/review/wave48-top10-task-aligned-v2.json');
const search = JSON.parse(input.toString('utf8').replace(/^\uFEFF/, ''));
const checked = verifyTop10(search, process.cwd());
if (checked.some((r: any) => r.state === 'FAILED')) throw Error('SOURCE_READBACK_FAILED');
const board = JSON.parse(readFileSync('.tmp/review/wave48-workboard-audit-v1.json','utf8'));
const tasks = board.openTop10Tasks.filter((t: any) => /^TOP10-07\b/.test(t.text));
if (tasks.length !== 1) throw Error('TASK_AMBIGUOUS');
const root = realpathSync(process.cwd());
const evidence: any[] = [];
// Resolve the implementation owners named by this task. Search results remain advisory.
const owners = [
  ['scripts/atlas/query-top10-cheirank-v1.mjs','rerankAlignedPageV1'],
  ['sveltekit-frontend/src/lib/server/atlas/indexing/symbol-ace-align-v1.ts','alignSymbols'],
  ['sveltekit-frontend/src/lib/server/atlas/retrieval/top10-cheirank-tool-v1.ts','readTop10CheirankToolV1']
];
for (const [sourceRef, name] of owners) {
  const file = realpathSync(path.join(root, sourceRef));
  if (!file.startsWith(root + path.sep)) throw Error('SOURCE_SCOPE');
  const bytes = readFileSync(file);
  const text = new TextDecoder('utf-8', {fatal:true, ignoreBOM:true}).decode(bytes);
  const ast = ts.createSourceFile(sourceRef, text, ts.ScriptTarget.Latest, true);
  const declarations = ast.statements.filter((n): n is ts.FunctionDeclaration => ts.isFunctionDeclaration(n) && n.name?.text === name);
  if (declarations.length !== 1) throw Error('DECLARATION_AMBIGUOUS:' + name);
  const declaration = declarations[0];
  const startByte = Buffer.byteLength(text.slice(0,declaration.getStart(ast)), 'utf8');
  // Include the declaration header and bounded body prefix, preserving UTF-8 boundaries.
  const endChar = Math.min(declaration.end, declaration.getStart(ast) + 650);
  const endByte = Buffer.byteLength(text.slice(0,endChar), 'utf8');
  const row = {sourceRef, alignment:{sourceRevision:'sha256:' + sha(bytes)}};
  const excerpt = new TextDecoder('utf-8', {fatal:true}).decode(bytes.subarray(startByte,endByte));
  const spanSha256 = sha(bytes.subarray(startByte,endByte));
  const ref = 'proposal-evidence:' + sha(JSON.stringify([row.sourceRef,row.alignment.sourceRevision,startByte,endByte,spanSha256]));
  evidence.push({ref, ordinal:evidence.length, sourceRef:row.sourceRef, sourceRevision:row.alignment.sourceRevision,
    startByte,endByte,spanSha256,name,excerpt});
  if (evidence.length === 3) break;
}
if (!evidence.length) throw Error('NO_VERIFIED_EVIDENCE');
const bindings = evidence.map(({sourceRef,sourceRevision}) => ({sourceRef,sourceRevision})).sort((a,b)=>a.sourceRef.localeCompare(b.sourceRef));
const revision = 'wave48-top10-task-proposal-v1';
const manifest = buildContextManifestV2({schema:'atlas.context-manifest.v1', requestId:revision,
  snapshotId:sha(input),graphRevision:null,query:tasks[0].text, candidateBucket:8,candidateCount:evidence.length,
  tokenBudget:4096,selectedNodeKeys:evidence.map(e=>e.ref),evidenceRefs:evidence.map(e=>e.ref),producerRevision:revision},
  {selectedOrdinalSetChecksum:sha(JSON.stringify(evidence.map(e=>e.ordinal))),
   orderedSelectionChecksum:sha(JSON.stringify(evidence.map(e=>[e.ordinal,e.ref]))),
   ordinalMapChecksum:sha(JSON.stringify(evidence.map(e=>[e.ordinal,e.ref]))),retrievalPolicyRevision:revision,
   acePlaybookRevision:revision,evidenceRevisions:{sourceRevision:null,representationRevision:null,featureRevision:null,
    ontologyRevision:null,modelRevision:null,promptTemplateRevision:revision},sourceRevisionBindings:bindings,
   sourceRevisionBindingsChecksum:canonicalSha256V1({schema:'atlas.context-manifest-source-revision-bindings.v1',bindings})});
const content = JSON.stringify({instruction:'Propose a bounded implementation plan using only supplied evidence. Cite exact evidence IDs. Do not claim approval or execution.',
  task:tasks[0],manifestChecksum:manifest.identityChecksum,evidence});
const endpoint='http://127.0.0.1:8090';
const response=await fetch(endpoint+'/props',{signal:AbortSignal.timeout(5000),redirect:'error'});
if (!response.ok) throw Error('MODEL_PROPS_HTTP');
const props=await response.json() as any;
if (props.model_alias !== 'ornith-1.5-9b' || !props.build_info) throw Error('MODEL_IDENTITY');
const measured=await readSerializedChatTokensV1({endpoint,modelId:props.model_alias,messages:[{role:'user',content}],timeoutMs:10000});
if (measured.tokens > 4096) throw Error('TOKEN_BUDGET');
const plan=buildPromptPlanV1({requestId:manifest.v1.requestId,contextManifestChecksum:manifest.identityChecksum,
  tokenizerRevision:'runtime-props:'+sha(JSON.stringify([props.model_path,props.build_info,props.model_alias])),
  promptTemplateRevision:revision,instructionRevision:revision,maxInputTokens:4096,
  segments:[{ordinal:0,kind:'USER_QUERY',packetKey:null,evidenceRefs:evidence.map(e=>e.ref),
    contentChecksum:sha(content),tokenCount:measured.tokens}]});
const report={schema:'atlas.top10-task-ace-proposal.v1',task:tasks[0],inputSha256:sha(input),manifest,plan,measured,
  evidence,modelAlias:props.model_alias,canonicalAuthority:false,productionAdmission:false,trainingEligible:false,
  executionAuthorized:false,graphAdmission:false};
writeFileSync('.tmp/review/wave48-top10-task-ace-v2.json',JSON.stringify(report,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({task:tasks[0].taskKey,evidence:evidence.length,tokens:measured.tokens}));
