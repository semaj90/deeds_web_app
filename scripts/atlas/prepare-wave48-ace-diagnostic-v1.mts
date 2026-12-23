import { createHash } from 'node:crypto';
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { buildContextManifestV2 } from '../../sveltekit-frontend/src/lib/server/atlas/graph/context-manifest-v2.js';
import { buildPromptPlanV1 } from '../../sveltekit-frontend/src/lib/server/atlas/prefill/prompt-plan-v1.js';
import { canonicalSha256V1 } from '../../sveltekit-frontend/src/lib/server/atlas/prefill/canonical-hash-v1.js';
import { readSerializedChatTokensV1 } from '../../sveltekit-frontend/src/lib/server/atlas/context/serialized-chat-token-readback-v1.js';

const root = realpathSync(process.cwd());
const sha = (v: string | Buffer) => createHash('sha256').update(v).digest('hex');
const input = readFileSync('.tmp/review/wave48-task-function-integrity-v3.json');
const audit = JSON.parse(input.toString('utf8'));
const rows = audit.results.filter((r: any) => r.classification === 'SOURCE_BOUND_PROPOSAL' &&
  r.declaration.byteEnd-r.declaration.byteStart <= 1200);
const evidence: any[] = [];
for (const row of rows) {
  if (evidence.some(e => e.sourceRef === row.sourceRef)) continue;
  const file = realpathSync(path.resolve(root, row.sourceRef));
  if (!file.startsWith(root + path.sep)) throw Error('SOURCE_SCOPE');
  const bytes = readFileSync(file);
  const { byteStart, byteEnd, declarationSha256, signature } = row.declaration;
  if ('sha256:' + sha(bytes) !== row.sourceRevision || sha(bytes.subarray(byteStart, byteEnd)) !== declarationSha256)
    throw Error('SOURCE_DRIFT:' + row.sourceRef);
  const excerpt = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(byteStart, byteEnd));
  const ordinal = evidence.length;
  const ref = 'proposal-evidence:' + sha(JSON.stringify([row.sourceRef,row.sourceRevision,byteStart,byteEnd,declarationSha256]));
  evidence.push({ ordinal, ref, sourceRef: row.sourceRef, sourceRevision: row.sourceRevision,
    byteStart, byteEnd, declarationSha256, symbolName: row.symbolName, signature, excerpt });
  if (evidence.length === 3) break;
}
if (!evidence.length) throw Error('NO_SOURCE_BOUND_EVIDENCE');
const bindings = evidence.map(({sourceRef,sourceRevision}) => ({sourceRef,sourceRevision}))
  .sort((a,b) => a.sourceRef.localeCompare(b.sourceRef));
const query = 'Which source declarations provide task-function candidate verification?';
const revision = 'wave48-source-proposal-v1';
const manifest = buildContextManifestV2({schema:'atlas.context-manifest.v1', requestId:revision,
  snapshotId:sha(input), graphRevision:null, query, candidateBucket:8, candidateCount:evidence.length,
  tokenBudget:4096, selectedNodeKeys:evidence.map(e => e.ref), evidenceRefs:evidence.map(e => e.ref),
  producerRevision:revision}, {
  selectedOrdinalSetChecksum:sha(JSON.stringify(evidence.map(e => e.ordinal))),
  orderedSelectionChecksum:sha(JSON.stringify(evidence.map(e => [e.ordinal,e.ref]))),
  ordinalMapChecksum:sha(JSON.stringify(evidence.map(e => [e.ordinal,e.ref]))),
  retrievalPolicyRevision:revision, acePlaybookRevision:revision,
  evidenceRevisions:{sourceRevision:null,representationRevision:null,featureRevision:null,
    ontologyRevision:null,modelRevision:null,promptTemplateRevision:revision},
  sourceRevisionBindings:bindings,
  sourceRevisionBindingsChecksum:canonicalSha256V1({schema:'atlas.context-manifest-source-revision-bindings.v1',bindings})
});
const content = JSON.stringify({instruction:'Use only the selected source excerpts. Cite evidence refs. Abstain if insufficient.',
  query, manifestChecksum:manifest.identityChecksum, evidence});
const endpoint = 'http://127.0.0.1:8090';
const response = await fetch(endpoint+'/props',{signal:AbortSignal.timeout(5000),redirect:'error'});
if (!response.ok) throw Error('MODEL_PROPS_HTTP_'+response.status);
const props = await response.json() as any;
if (props.model_alias !== 'ornith-1.5-9b' || !props.build_info) throw Error('MODEL_IDENTITY');
const measured = await readSerializedChatTokensV1({endpoint,modelId:props.model_alias,
  messages:[{role:'user',content}],timeoutMs:10000});
if (measured.tokens > 4096) throw Error('TOKEN_BUDGET');
const plan = buildPromptPlanV1({requestId:manifest.v1.requestId,contextManifestChecksum:manifest.identityChecksum,
  tokenizerRevision:'runtime-props:'+sha(JSON.stringify([props.model_path,props.build_info,props.model_alias])),
  promptTemplateRevision:revision,instructionRevision:revision,
  segments:[{ordinal:0,kind:'EVIDENCE',packetKey:null,evidenceRefs:evidence.map(e => e.ref),
    contentChecksum:sha(content),tokenCount:measured.tokens}],maxInputTokens:4096});
const report = {schema:'atlas.wave48.ace-diagnostic.v1',inputSha256:sha(input),manifest,plan,measured,
  contentSha256:sha(content),model:props.model_alias,build:props.build_info,
  evidence:evidence.map(({excerpt:_,...e}) => e),workspaceAdmission:false,canonicalAuthority:false,
  productionAdmission:false,trainingEligible:false,inferencePerformed:false,writesPerformed:false};
writeFileSync('.tmp/review/wave48-ace-diagnostic-v1.json',JSON.stringify(report,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({sources:evidence.length,tokens:measured.tokens,manifest:manifest.identityChecksum}));
