import { createHash } from 'node:crypto';
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { buildContextManifestV2 } from '../../sveltekit-frontend/src/lib/server/atlas/graph/context-manifest-v2.js';
import { buildPromptPlanV1 } from '../../sveltekit-frontend/src/lib/server/atlas/prefill/prompt-plan-v1.js';
import { canonicalSha256V1 } from '../../sveltekit-frontend/src/lib/server/atlas/prefill/canonical-hash-v1.js';
import { readSerializedChatTokensV1 } from '../../sveltekit-frontend/src/lib/server/atlas/context/serialized-chat-token-readback-v1.js';
const sha = (v: string | Buffer) => createHash('sha256').update(v).digest('hex');
const read = (p: string) => readFileSync('.tmp/review/' + p);
const lines = (b: Buffer) => b.toString('utf8').trimEnd().split(/\r?\n/).map(JSON.parse);
const corpus = read('wave48-frozen-enriched-v4.ndjson');
const queries = read('wave48-evaluation-cohorts-v4-queries.ndjson');
const rankingRaw = read('wave48-frozen-rrf-diagnostic-v1.json');
const ranking = JSON.parse(rankingRaw.toString());
if (ranking.corpusSha256 !== sha(corpus) || ranking.querySha256 !== sha(queries)) throw Error('RANK_BINDING');
const docs = new Map<string, any>(lines(corpus).map(r => [r.candidateId,r]));
const query = lines(queries).find(q => q.queryKind === 'EXACT_SYMBOL');
const result = ranking.results.find((r: any) => r.ordinal === query.ordinal);
const root = realpathSync('.');
const evidence = result.top.filter((hit: any) => docs.get(hit.candidateId)?.coordinateSpace === 'SOURCE_UTF8_BYTES')
  .slice(0, 3).map((hit: any, ordinal: number) => {
  const r = docs.get(hit.candidateId);
  if (!r || r.coordinateSpace !== 'SOURCE_UTF8_BYTES') throw Error('SOURCE_REQUIRED');
  const file = realpathSync(path.resolve(root,r.sourceRef));
  if (!file.startsWith(root + path.sep)) throw Error('SOURCE_SCOPE');
  const bytes = readFileSync(file), span = bytes.subarray(r.startByte,r.endByte);
  if ('sha256:' + sha(bytes) !== r.sourceRevision || sha(span) !== r.contentSha256 ||
      !span.equals(Buffer.from(r.text))) throw Error('SOURCE_DRIFT');
  return {selectionRank:ordinal + 1,candidateOrdinal:r.ordinal,ref:'proposal-evidence:' + r.candidateId,sourceRef:r.sourceRef,
    sourceRevision:r.sourceRevision,startByte:r.startByte,endByte:r.endByte,
    contentSha256:r.contentSha256,symbolName:r.symbolName,rankScore:hit.score,
    excerpt:new TextDecoder('utf-8',{fatal:true}).decode(span)};
});
if (!evidence.length) throw Error('NO_SOURCE_BYTE_EVIDENCE');
const bindings = [...new Map(evidence.map((e: any) => [e.sourceRef,{sourceRef:e.sourceRef,sourceRevision:e.sourceRevision}])).values()]
  .sort((a: any,b: any) => a.sourceRef.localeCompare(b.sourceRef));
const revision = 'wave48-ranked-proposal-v1';
const refs = evidence.map((e: any) => e.ref);
const manifest = buildContextManifestV2({schema:'atlas.context-manifest.v1',requestId:revision,
  snapshotId:sha(corpus),graphRevision:null,query:query.query,candidateBucket:8,candidateCount:evidence.length,
  tokenBudget:4096,selectedNodeKeys:refs,evidenceRefs:refs,producerRevision:revision}, {
  selectedOrdinalSetChecksum:sha(JSON.stringify(evidence.map((e: any) => e.candidateOrdinal).sort((a: number,b: number)=>a-b))),
  orderedSelectionChecksum:sha(JSON.stringify(evidence.map((e: any) => [e.candidateOrdinal,e.ref]))),
  ordinalMapChecksum:JSON.parse(read('wave48-frozen-enriched-v4.json').toString()).ordinalEpoch.slice(7),
  retrievalPolicyRevision:revision,acePlaybookRevision:revision,
  evidenceRevisions:{sourceRevision:null,representationRevision:null,featureRevision:null,ontologyRevision:null,
    modelRevision:null,promptTemplateRevision:revision},sourceRevisionBindings:bindings,
  sourceRevisionBindingsChecksum:canonicalSha256V1({schema:'atlas.context-manifest-source-revision-bindings.v1',bindings})
});
const content = JSON.stringify({instruction:'Use only source excerpts. Cite evidence refs. Abstain if insufficient.',
  query:query.query,manifestChecksum:manifest.identityChecksum,evidence});
const endpoint = 'http://127.0.0.1:8090';
const response = await fetch(endpoint+'/props',{signal:AbortSignal.timeout(5000),redirect:'error'});
if (!response.ok) throw Error('MODEL_PROPS');
const props = await response.json() as any;
if (props.model_alias !== 'ornith-1.5-9b' || !props.build_info) throw Error('MODEL_IDENTITY');
const measured = await readSerializedChatTokensV1({endpoint,modelId:props.model_alias,
  messages:[{role:'user',content}],timeoutMs:10000});
if (measured.tokens > 4096) throw Error('TOKEN_BUDGET');
const plan = buildPromptPlanV1({requestId:manifest.v1.requestId,contextManifestChecksum:manifest.identityChecksum,
  tokenizerRevision:'runtime-props:'+sha(JSON.stringify([props.model_path,props.build_info,props.model_alias])),
  promptTemplateRevision:revision,instructionRevision:revision,
  segments:[{ordinal:0,kind:'EVIDENCE',packetKey:null,evidenceRefs:refs,contentChecksum:sha(content),
    tokenCount:measured.tokens}],maxInputTokens:4096});
const report = {schema:'atlas.wave48.ranked-ace-proposal.v1',rankingSha256:sha(rankingRaw),corpusSha256:sha(corpus),
  querySha256:sha(query.query),manifest,plan,measured,contentSha256:sha(content),model:props.model_alias,
  evidence,workspaceAdmission:false,canonicalAuthority:false,productionAdmission:false,trainingEligible:false,
  inferencePerformed:false,writesPerformed:false};
writeFileSync('.tmp/review/wave48-ranked-ace-proposal-v2.json',JSON.stringify(report,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({sources:evidence.length,tokens:measured.tokens,manifest:manifest.identityChecksum}));
