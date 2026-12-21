import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync} from 'node:fs';
import {loadRepoEnv} from './connection-config.mjs';
import {eg2Turbo8Mrl512RecipeRevisionV1} from './lib/eg2-turbo8-projection-input-contract-v1.mjs';
import {assessGoEg2BindingProbeV1} from './lib/go-eg2-binding-probe-v1.mjs';

const [receiptPath,output,workspaceId]=process.argv.slice(2);
if(!receiptPath || !/^\.tmp\/review\/[\w.-]+\.json$/.test(output??'')) throw Error('SCRATCH_OUTPUT_REQUIRED');
// The Qdrant projection uses the workspace UUID, which can differ from the repository slug.
if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(workspaceId??'')) {
  throw Error('EXPLICIT_WORKSPACE_UUID_REQUIRED');
}
const bytes=readFileSync(receiptPath),receipt=JSON.parse(bytes);
const registry=receipt.schema==='atlas.eg2-turbo8-serving-registry-audit.v1';
const workspaceRevision=registry ? receipt.results?.[0]?.workspaceRevision : receipt.workspaceRevision;
if((!registry && receipt.schema!=='atlas.eg2-source-byte-qualification.v1') || receipt.writesPerformed!==false ||
  !/^sha256:[a-f0-9]{64}$/.test(workspaceRevision??'') ||
  (registry && (!receipt.servingPair?.qualified || receipt.results.length!==2 ||
    !receipt.results.every(row=>row.qualified && row.workspaceRevision===workspaceRevision)))) throw Error('SOURCE_RECEIPT_INVALID');
const token=loadRepoEnv().SERVICE_AUTH_TOKEN;
if(!token) throw Error('SERVICE_TOKEN_NOT_CONFIGURED');
const sha=b=>createHash('sha256').update(b).digest('hex');
const projectionRevision=eg2Turbo8Mrl512RecipeRevisionV1();
const fullRegistry = registry && receipt.results.find(row => row.collection === 'codebase_chunks_eg2_768_turbo8');
if (!fullRegistry?.registryRevision || receipt.projectionRevision !== projectionRevision)
  throw Error('QUALIFIED_FULL_REGISTRY_REQUIRED');
const results=[];
for(const scoped of [false,true]) {
  const response=await fetch('http://127.0.0.1:8100/search/codebase',{
    method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+token},
    body:JSON.stringify({query:'Where is MRL512 projection admission validated?',limit:3,
      representation_id:'embeddinggemma2_768',projection_revision:projectionRevision,
      ...(scoped?{atlas_context:{workspace_id:workspaceId,workspace_revision:workspaceRevision}}:{})}),
    signal:AbortSignal.timeout(20000)});
  const data=await response.json();
  const assessment=scoped && response.ok ? assessGoEg2BindingProbeV1(data, {
    workspaceRevision, projectionRevision, registryRevision:fullRegistry.registryRevision,
    candidateRepresentationId:'semantic_768_eg2_trt_rtx_v1'
  }) : null;
  results.push({scope:scoped?'REPOSITORY':'UNSCOPED',http:response.status,errorCode:data.error_code??null,
    chunkCount:Array.isArray(data.chunks)?data.chunks.length:null,representation:data.representation_used??null,
    qualifiedChunkCount:Array.isArray(data.chunks)?data.chunks.filter(c=>c?.canonical_lineage_status==='QUALIFIED'
      && c.workspace_revision===workspaceRevision && typeof c.packet_key==='string' && c.packet_key.length>0
      && typeof c.source_ref==='string' && c.source_ref.length>0 && /^sha256:[a-f0-9]{64}$/.test(c.source_revision??'')).length:null,
    pgReconciledCount:data.query_stage_trace?.pg_reconciled_count??null,
    candidateCount:data.query_stage_trace?.qdrant_candidate_count??null,assessment,
    modelId:data.embedding_model_id??null,modelRevision:data.embedding_model_revision??null,
    queryVectorDigestReturned:Boolean(data.verified_query_vector_sha256)});
}
const report={schema:'atlas.go-eg2-binding-probe.v1',sourceReceiptSha256:sha(bytes),sourceReceiptSchema:receipt.schema,
  workspaceId,workspaceRevision,projectionRevision,results,writesPerformed:false,
  productionAdmission:false,contextManifestProven:false};
const json=JSON.stringify(report,null,2);writeFileSync(output,json,{flag:'wx'});
console.log(JSON.stringify({output,results,sha256:sha(json)}));
// HTTP 200 with an empty result can conceal an incorrect workspace filter.
// A serving probe needs actual candidates independently reconciled to PostgreSQL.
const [unscoped, scoped] = results;
if (unscoped.http !== 503 || unscoped.errorCode !== 'EG2_WORKSPACE_BINDING_REQUIRED' ||
    scoped.http !== 200 || scoped.errorCode !== null || !scoped.chunkCount ||
    scoped.pgReconciledCount !== scoped.chunkCount || scoped.qualifiedChunkCount !== scoped.chunkCount ||
    !scoped.assessment || scoped.assessment.failures.length || scoped.candidateCount < scoped.chunkCount) {
  process.exitCode = 1;
}
