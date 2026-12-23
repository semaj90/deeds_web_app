import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl, REPO_ROOT } from './connection-config.mjs';
import { readContainedSourceBytesV1 } from './lib/eg2-write-authority-guard-v1.mjs';
import { adaptTreeSitterEvidence } from './lib/treesitter-structural-observation-v1.mjs';
import { qualifyChunkSourceSpanV1 } from './lib/chunk-source-span-v1.mjs';
import { planStructuralResidualsV1 } from './lib/structural-chunk-units-v1.mjs';
import { formatEg2DocumentInputV1 } from './lib/eg2-rechunk-plan-v1.mjs';
import { tokenizeInBoundedBatchesV1 } from './lib/eg2-reembed-batch-v1.mjs';

const sha = b => createHash('sha256').update(b).digest('hex');
const input = readFileSync('.tmp/review/wave48-exact-source-lineage-census-v2.json');
const census = JSON.parse(input);
if (census.schema !== 'atlas.wave48.exact-source-lineage-census.v2') throw Error('CENSUS_SCHEMA');
const selected = census.results.filter(r => r.bindingVerified && r.matchingChunks === 0).slice(0,8);
if (selected.length !== 8) throw Error('EIGHT_SOURCE_CANDIDATES_REQUIRED');
const health = await fetch('http://127.0.0.1:8094/health', {signal:AbortSignal.timeout(5000)}).then(r=>r.json());
const tokenizer = health.artifacts?.tokenizer_sha256;
if (health.status !== 'ok' || !/^[a-f0-9]{64}$/.test(tokenizer ?? '')) throw Error('TOKENIZER_IDENTITY_REQUIRED');
const countTokens = async texts => (await tokenizeInBoundedBatchesV1({texts,maxBatch:Math.min(4,health.max_batch),
  maxTokens:health.max_tokens,expectedModelId:health.model_id,requestSlice:async slice => {
    const r = await fetch('http://127.0.0.1:8094/tokenize',{method:'POST',headers:{'content-type':'application/json'},
      body:JSON.stringify({texts:slice}),signal:AbortSignal.timeout(15000)});
    if (!r.ok) throw Error('TOKENIZER_UNAVAILABLE');
    const data = await r.json();
    if (data.tokenizer_sha256 !== tokenizer) throw Error('TOKENIZER_DRIFT');
    return data;
  }})).tokenCounts;
const db = new pg.Client({connectionString:resolveDatabaseUrl(loadRepoEnv()),connectionTimeoutMillis:5000,statement_timeout:15000});
await db.connect();
const bindings = [];
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const identity = (await db.query("SELECT current_database() db,current_setting('transaction_read_only') ro")).rows[0];
  if (identity.db !== 'legal_ai_db' || identity.ro !== 'on') throw Error('READ_ONLY_REQUIRED');
  for (const item of selected) {
    const bytes = readContainedSourceBytesV1(REPO_ROOT,item.sourceRef);
    const digest = sha(bytes), revision = 'sha256:' + digest;
    const rows = (await db.query(`SELECT p.source_ref,p.source_revision,p.workspace_revision_key,p.lineage_binding_checksum,
      b.content_digest,b.byte_length,b.producer_revision,b.binding_checksum FROM public.atlas_packets p
      JOIN public.atlas_workspace_source_bindings b ON b.repo_id='deeds-web-app' AND b.canonical_source_ref=p.source_ref
      AND b.source_revision=p.source_revision AND b.workspace_revision=p.workspace_revision_key
      WHERE p.packet_key=$1 AND NOT EXISTS(SELECT 1 FROM public.atlas_packet_chunk_lineage l WHERE l.packet_key=p.packet_key)`,[item.packetKey])).rows;
    const b = rows[0];
    const expected = b && sha(['deeds-web-app',b.workspace_revision_key,item.sourceRef,revision,digest,bytes.length,b.producer_revision].join(':'));
    if (rows.length !== 1 || b.source_ref !== item.sourceRef || b.source_revision !== revision ||
      b.workspace_revision_key !== item.historicalWorkspace || b.content_digest !== digest || Number(b.byte_length) !== bytes.length ||
      !b.producer_revision || b.binding_checksum !== expected || b.lineage_binding_checksum !== expected) throw Error('SOURCE_BINDING_DRIFT');
    const graph = (await db.query(`SELECT DISTINCT repository_id,execution_id FROM public.graphify_execution_file_membership_v2
      WHERE repository_id='repo:root' AND workspace_revision=$1 AND source_ref=$2 AND code_source_revision=$3
      AND replace(content_hash,'sha256:','')=$4 AND byte_length=$5 ORDER BY execution_id LIMIT 32`,
      [b.workspace_revision_key,item.sourceRef,revision,digest,bytes.length])).rows;
    bindings.push({item,bytes,revision,workspace:b.workspace_revision_key,binding:expected,graph});
  }
  await db.query('ROLLBACK');
} finally { await db.end(); }
const results = [];
for (const b of bindings) {
  const source = new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(b.bytes);
  const language = b.item.sourceRef.endsWith('.py') ? 'python' : b.item.sourceRef.endsWith('.ts') ? 'typescript' : 'javascript';
  const response = await fetch('http://127.0.0.1:8095/ast/chunk',{method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({source,language,filePath:b.item.sourceRef,sourceRef:b.item.sourceRef,sourceRevision:b.revision,
      workspaceRevision:b.workspace}),signal:AbortSignal.timeout(20000)});
  if (!response.ok) throw Error('AST_UNAVAILABLE');
  const raw = await response.json();
  if (raw.source_revision !== b.revision || raw.source_ref !== b.item.sourceRef || raw.workspace_revision !== b.workspace)
    throw Error('AST_IDENTITY_MISMATCH');
  const ast = adaptTreeSitterEvidence({sourceRef:b.item.sourceRef,sourceRevision:b.revision,response:raw});
  // Oversized declarations are covered by the residual planner without claiming a symbol.
  const nodes = ast.chunks.filter(n=>n.name && n.startByte>=0 && n.endByte>n.startByte && n.endByte<=b.bytes.length &&
      formatEg2DocumentInputV1(b.item.sourceRef,b.bytes.subarray(n.startByte,n.endByte).toString('utf8')).length <= 8000)
    .sort((a,c)=>a.startByte-c.startByte || c.endByte-a.endByte).slice(0,128);
  const counts = await countTokens(nodes.map(n=>formatEg2DocumentInputV1(b.item.sourceRef,b.bytes.subarray(n.startByte,n.endByte).toString('utf8'))));
  const units = []; let end = 0;
  for (const [i,n] of nodes.entries()) {
    if (n.startByte < end || counts[i] < 1 || counts[i] > 512) continue;
    const text = b.bytes.subarray(n.startByte,n.endByte).toString('utf8');
    const span = qualifyChunkSourceSpanV1({sourceBytes:b.bytes,chunkContent:text,sourceRef:b.item.sourceRef,startByte:n.startByte,endByte:n.endByte});
    if (span.status !== 'BYTE_MATCH_NOT_ADMITTED') continue;
    units.push({startByte:n.startByte,endByte:n.endByte,tokenCount:counts[i],contentSha256:sha(Buffer.from(text)),
      kind:n.kind,name:n.name,astEvidenceKey:n.evidenceKey}); end=n.endByte;
  }
  const residual = await planStructuralResidualsV1({bytes:b.bytes,sourceRef:b.item.sourceRef,
    spans:units.map(u=>[u.startByte,u.endByte]),countTokens,maxTokens:512});
  for (const c of residual.chunks) units.push({startByte:c.byteStart,endByte:c.byteEnd,tokenCount:c.tokenCount,
    contentSha256:c.contentSha256,kind:'SOURCE_TEXT_ONLY',name:null,astEvidenceKey:null});
  units.sort((a,c)=>a.startByte-c.startByte);
  results.push({packetKey:b.item.packetKey,sourceRef:b.item.sourceRef,sourceRevision:b.revision,
    historicalWorkspace:b.workspace,workspaceBindingChecksum:b.binding,graphExecutionIds:b.graph.map(g=>g.execution_id),
    graphRepositoryId:new Set(b.graph.map(g=>g.repository_id)).size===1?b.graph[0].repository_id:null,
    sourceNamespace:null,syntaxStatus:ast.syntaxStatus,
    astObservationChecksum:ast.observationChecksum,extractor:ast.extractor,units,
    disposition:'REBUILD_PROPOSAL_ONLY',executionEligible:false});
}
const report = {schema:'atlas.wave48.structural-rebuild-proposal.v1',inputSha256:sha(input),tokenizerSha256:tokenizer,
  modelId:health.model_id,results,trustedWorkspaceRevision:null,writesPerformed:false,canonicalAuthority:false,
  productionAdmission:false,trainingEligible:false};
writeFileSync('.tmp/review/wave48-structural-rebuild-proposal-v2.json',JSON.stringify(report,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({packets:results.length,units:results.reduce((n,r)=>n+r.units.length,0),
  graphBound:results.filter(r=>r.graphRepositoryId).length,writesPerformed:false}));
