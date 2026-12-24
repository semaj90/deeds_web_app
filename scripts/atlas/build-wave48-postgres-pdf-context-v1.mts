import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { buildContextManifestV2 } from '../../sveltekit-frontend/src/lib/server/atlas/graph/context-manifest-v2.js';
import { buildPromptPlanV1 } from '../../sveltekit-frontend/src/lib/server/atlas/prefill/prompt-plan-v1.js';
const base = '.tmp/review/wave48-postgresql-pdf-v4';
const read = (p:string) => JSON.parse(readFileSync(p,'utf8'));
const sha = (b:string|Buffer) => createHash('sha256').update(b).digest('hex');
const verified = read(base+'/ace-verified-proposal-v1.json');
const attempt = read(base+'/ace-proposal-v3.json');
const receipt = read(base+'/receipt.json');
const refs: string[] = attempt.packet.evidence.map((e:any)=>e.ref);
if (!refs.includes(verified.evidenceRef) || verified.chatTemplateTokens > 4096) throw Error('EVIDENCE_OR_BUDGET');
const mapHash = sha(JSON.stringify(refs));
const manifest = buildContextManifestV2({
  schema:'atlas.context-manifest.v1', requestId:'pdf-diagnostic:'+receipt.sourceSha256.slice(0,16),
  snapshotId:'local-pdf:'+receipt.sourceSha256, graphRevision:null, candidateCount:refs.length,
  producerRevision:'wave48-pdf-diagnostic-v1', query:attempt.packet.query, tokenBudget:4096,
  candidateBucket:32, selectedNodeKeys:refs, evidenceRefs:refs
}, {selectedOrdinalSetChecksum:mapHash, ordinalMapChecksum:mapHash,
  orderedSelectionChecksum:mapHash, retrievalPolicyRevision:'local-pdf-diagnostic-v1',
  acePlaybookRevision:'local-pdf-diagnostic-v1', evidenceRevisions:{
    sourceRevision:'sha256:'+receipt.sourceSha256, representationRevision:null, featureRevision:null,
    ontologyRevision:attempt.packet.ontologyRevision, modelRevision:verified.modelAlias, promptTemplateRevision:null
  }});
// Whole-template count was measured by the serving tokenizer. Do not estimate individual segments.
const plan = buildPromptPlanV1({requestId:manifest.v1.requestId,contextManifestChecksum:manifest.identityChecksum,
  tokenizerRevision:'llama-server-tokenizer-unpinned', promptTemplateRevision:'pdf-diagnostic-v1',
  instructionRevision:'pdf-diagnostic-v1', contextLimitTokens:4096,reservedOutputTokens:512,maxInputTokens:3584,
  segments:[{ordinal:0,kind:'EVIDENCE',packetKey:null,evidenceRefs:refs,
    contentChecksum:sha(JSON.stringify(attempt.packet)),tokenCount:verified.chatTemplateTokens}]});
writeFileSync(base+'/context-manifest-plan-v1.json',JSON.stringify({schema:'atlas.wave48.pdf-context-diagnostic.v1',
  manifest,plan,measurementScope:'WHOLE_RENDERED_CHAT_TEMPLATE',sourceAuthority:'LOCAL_PDF_ONLY',
  canonicalAuthority:false,productionAdmission:false},null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({manifest:manifest.identityChecksum, tokens:plan.totalTokens}));
