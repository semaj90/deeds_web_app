import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync} from 'node:fs';
import {loadRepoEnv} from './connection-config.mjs';
import {eg2Turbo8Mrl512RecipeRevisionV1} from './lib/eg2-turbo8-projection-input-contract-v1.mjs';

const [receiptPath,output]=process.argv.slice(2);
if(!receiptPath || !/^\.tmp\/review\/[\w.-]+\.json$/.test(output??'')) throw Error('SCRATCH_OUTPUT_REQUIRED');
const bytes=readFileSync(receiptPath),receipt=JSON.parse(bytes);
if(receipt.schema!=='atlas.eg2-source-byte-qualification.v1' || receipt.writesPerformed!==false ||
  !/^sha256:[a-f0-9]{64}$/.test(receipt.workspaceRevision??'')) throw Error('SOURCE_RECEIPT_INVALID');
const token=loadRepoEnv().SERVICE_AUTH_TOKEN;
if(!token) throw Error('SERVICE_TOKEN_NOT_CONFIGURED');
const sha=b=>createHash('sha256').update(b).digest('hex');
const projectionRevision=eg2Turbo8Mrl512RecipeRevisionV1();
const results=[];
for(const scoped of [false,true]) {
  const response=await fetch('http://127.0.0.1:8100/search/codebase',{
    method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+token},
    body:JSON.stringify({query:'Where is MRL512 projection admission validated?',limit:3,
      representation_id:'embeddinggemma2_768',projection_revision:projectionRevision,
      ...(scoped?{atlas_context:{workspace_id:'deeds-web-app',workspace_revision:receipt.workspaceRevision}}:{})}),
    signal:AbortSignal.timeout(20000)});
  const data=await response.json();
  results.push({scope:scoped?'REPOSITORY':'UNSCOPED',http:response.status,errorCode:data.error_code??null,
    chunkCount:Array.isArray(data.chunks)?data.chunks.length:null,representation:data.representation_used??null});
}
const report={schema:'atlas.go-eg2-binding-probe.v1',sourceReceiptSha256:sha(bytes),
  workspaceRevision:receipt.workspaceRevision,projectionRevision,results,writesPerformed:false,
  productionAdmission:false,contextManifestProven:false};
const json=JSON.stringify(report,null,2);writeFileSync(output,json,{flag:'wx'});
console.log(JSON.stringify({output,results,sha256:sha(json)}));
