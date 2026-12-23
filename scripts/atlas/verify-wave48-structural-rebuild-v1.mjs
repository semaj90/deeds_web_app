import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { REPO_ROOT } from './connection-config.mjs';
import { readContainedSourceBytesV1 } from './lib/eg2-write-authority-guard-v1.mjs';
import { formatEg2DocumentInputV1 } from './lib/eg2-rechunk-plan-v1.mjs';
import { tokenizeInBoundedBatchesV1 } from './lib/eg2-reembed-batch-v1.mjs';
import { adaptTreeSitterEvidence } from './lib/treesitter-structural-observation-v1.mjs';

const sha = b => createHash('sha256').update(b).digest('hex');
const raw = readFileSync('.tmp/review/wave48-structural-rebuild-proposal-v2.json');
const plan = JSON.parse(raw), census = readFileSync('.tmp/review/wave48-exact-source-lineage-census-v2.json');
if (plan.schema !== 'atlas.wave48.structural-rebuild-proposal.v1' || plan.inputSha256 !== sha(census) ||
    plan.results.length !== 8 || new Set(plan.results.map(r=>r.packetKey)).size !== 8) throw Error('PLAN_BINDING');
const health = await fetch('http://127.0.0.1:8094/health',{signal:AbortSignal.timeout(5000)}).then(r=>r.json());
if (health.status !== 'ok' || health.artifacts?.tokenizer_sha256 !== plan.tokenizerSha256 || health.model_id !== plan.modelId)
  throw Error('TOKENIZER_DRIFT');
let units = 0, named = 0, bytesChecked = 0, parserVerified = 0;
for (const row of plan.results) {
  const bytes = readContainedSourceBytesV1(REPO_ROOT,row.sourceRef);
  if ('sha256:'+sha(bytes) !== row.sourceRevision) throw Error('SOURCE_DRIFT');
  const response = await fetch('http://127.0.0.1:8095/ast/chunk',{method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({source:bytes.toString('utf8'),language:row.sourceRef.endsWith('.py')?'python':row.sourceRef.endsWith('.ts')?'typescript':'javascript',
      filePath:row.sourceRef,sourceRef:row.sourceRef,sourceRevision:row.sourceRevision,workspaceRevision:row.historicalWorkspace}),
    signal:AbortSignal.timeout(20000)});
  if (!response.ok) throw Error('AST_UNAVAILABLE');
  const rawAst = await response.json();
  if (rawAst.source_ref !== row.sourceRef || rawAst.source_revision !== row.sourceRevision || rawAst.workspace_revision !== row.historicalWorkspace)
    throw Error('AST_IDENTITY');
  const ast = adaptTreeSitterEvidence({sourceRef:row.sourceRef,sourceRevision:row.sourceRevision,response:rawAst});
  if (ast.observationChecksum !== row.astObservationChecksum) throw Error('AST_DRIFT');
  let cursor = 0;
  const texts = [];
  for (const u of row.units) {
    if (!Number.isSafeInteger(u.startByte) || !Number.isSafeInteger(u.endByte) || u.startByte < cursor ||
        u.endByte <= u.startByte || u.endByte > bytes.length || /\S/u.test(bytes.subarray(cursor,u.startByte).toString('utf8')))
      throw Error('SPAN_COVERAGE_OR_ORDER');
    const span = bytes.subarray(u.startByte,u.endByte);
    if (sha(span) !== u.contentSha256 || !Buffer.from(span.toString('utf8')).equals(span)) throw Error('SPAN_DIGEST');
    if (u.name && (!u.astEvidenceKey || u.kind === 'SOURCE_TEXT_ONLY')) throw Error('SYMBOL_EVIDENCE');
    if (u.name) {
      if (!ast.chunks.some(n=>n.evidenceKey===u.astEvidenceKey && n.name===u.name && n.kind===u.kind &&
        n.startByte===u.startByte && n.endByte===u.endByte)) throw Error('SYMBOL_NOT_IN_PARSER');
      parserVerified++;
    }
    texts.push(formatEg2DocumentInputV1(row.sourceRef,span.toString('utf8')));
    cursor = u.endByte; units++; if (u.name) named++; bytesChecked += span.length;
  }
  if (/\S/u.test(bytes.subarray(cursor).toString('utf8'))) throw Error('TAIL_COVERAGE');
  const counts = (await tokenizeInBoundedBatchesV1({texts,maxBatch:Math.min(4,health.max_batch),maxTokens:health.max_tokens,
    expectedModelId:health.model_id,requestSlice:async slice=>{
      const response = await fetch('http://127.0.0.1:8094/tokenize',{method:'POST',headers:{'content-type':'application/json'},
        body:JSON.stringify({texts:slice}),signal:AbortSignal.timeout(15000)});
      if (!response.ok) throw Error('TOKENIZER_UNAVAILABLE');
      const data = await response.json(); if (data.tokenizer_sha256 !== plan.tokenizerSha256) throw Error('TOKENIZER_DRIFT');
      return data;
    }})).tokenCounts;
  if (counts.length !== row.units.length || counts.some((n,i)=>n !== row.units[i].tokenCount || n < 1 || n > 512))
    throw Error('TOKEN_COUNT_MISMATCH');
}
const receipt = {schema:'atlas.wave48.structural-rebuild-readback.v1',proposalSha256:sha(raw),packets:plan.results.length,
  units,named,parserVerified,bytesChecked,coverage:'ALL_NON_WHITESPACE',tokenizerSha256:plan.tokenizerSha256,
  sourceNamespaceVerified:false,canonicalChunksCreated:false,writesPerformed:false,canonicalAuthority:false,
  productionAdmission:false,trainingEligible:false};
writeFileSync('.tmp/review/wave48-structural-rebuild-readback-v2.json',JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify(receipt));
