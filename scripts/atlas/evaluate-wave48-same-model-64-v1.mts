import { readFileSync, writeFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createEmbeddingGemma2Onnx8094ExecutorV1, EG2_VERIFIED_8094_MANIFEST_SHA256 } from '../../sveltekit-frontend/src/lib/server/atlas/embedding/embeddinggemma2-challenger-executor-v1.js';
import { encodeCodeRetrievalQuery, encodeRetrievalDocument, projectEmbeddingGemmaMrlV1 } from '../../sveltekit-frontend/src/lib/server/atlas/embedding/embeddinggemma-task-representation-v1.js';
import { cosineV1 } from './lib/eg2-ranking-diagnostic-math-v1.mjs';

const sha = (b: string | Buffer) => createHash('sha256').update(b).digest('hex');
const root = realpathSync('.');
const read = (p: string) => readFileSync(path.join(root,p));
const raw = read('.tmp/review/wave35-query-feature-proposal-v2-source-bound.json');
const input = JSON.parse(raw.toString());
const cohortRaw = read('.tmp/review/lineage-query-replay-v10.json');
const cohort = JSON.parse(cohortRaw.toString().replace(/^\uFEFF/,''));
const board = JSON.parse(read('.tmp/review/wave35-current-program-v2.json').toString());
const task = board.tasks.find((t: any) => t.taskKey === 'parent-atlas-openspec-task-triage-pipeline:41');
if (!task || task.state !== 'OPEN' || sha(task.text) !== input.identity.querySha256 ||
    input.rows.length !== 64 || cohort.corpusManifest.length !== 64) throw Error('SCOPE');
const members = new Map<string,any>(cohort.corpusManifest.map((m:any)=>[m.canonicalId,m]));
const docs = input.rows.map((r:any) => {
  const m = members.get(r.canonicalId);
  const file = realpathSync(path.resolve(root,r.sourceRef));
  if (!file.startsWith(root+path.sep) || !m || m.sourceRef !== r.sourceRef ||
      m.sourceRevision !== r.sourceRevision || m.workspaceRevision !== r.workspaceRevision) throw Error('IDENTITY');
  const bytes = readFileSync(file);
  const chunk = bytes.subarray(m.byteStart,m.byteEnd);
  if ('sha256:'+sha(bytes) !== r.sourceRevision || sha(chunk) !== r.contentSha256) throw Error('SOURCE_DRIFT');
  return {row:r,formatted:encodeRetrievalDocument(new TextDecoder('utf-8',{fatal:true}).decode(chunk),r.sourceRef)};
});
if (new Set(docs.map((d:any)=>d.row.canonicalId)).size !== 64) throw Error('DUPLICATE');
const health:any = await (await fetch('http://127.0.0.1:8094/health',{signal:AbortSignal.timeout(5000)})).json();
if (JSON.stringify(health.providers) !== '["CPUExecutionProvider"]' ||
    JSON.stringify(health.requested_providers) !== '["CPUExecutionProvider"]') throw Error('CPU_ONLY');
const executor = createEmbeddingGemma2Onnx8094ExecutorV1({artifactManifestSha256:EG2_VERIFIED_8094_MANIFEST_SHA256,
  fetchImpl:(url,init)=>fetch(url,{...init,signal:AbortSignal.timeout(30000)})});
const query = await executor.embedNative768(encodeCodeRetrievalQuery(task.text).formattedText);
const dims = [768,512,256,128] as const;
const q = dims.map(d=>Array.from(projectEmbeddingGemmaMrlV1(query.vector,d)));
const results:any[] = [];
for (const d of docs) {
  const doc = await executor.embedNative768(d.formatted.formattedText);
  if (doc.modelRevision !== query.modelRevision) throw Error('MODEL_DRIFT');
  results.push({ordinal:d.row.ordinal,canonicalId:d.row.canonicalId,sourceRevision:d.row.sourceRevision,
    workspaceRevision:d.row.workspaceRevision,inputSha256:d.formatted.formattedTextChecksum,
    vectorSha256:doc.workerVectorSha256,cosines:Object.fromEntries(dims.map((dim,i)=>
      ['eg2_'+dim+'_cos',cosineV1(q[i],Array.from(projectEmbeddingGemmaMrlV1(doc.vector,dim)))]))});
}
const report = {schema:'atlas.wave48.same-model-64.v1',inputSha256:sha(raw),cohortSha256:sha(cohortRaw),
  querySha256:sha(task.text),queryVectorSha256:query.workerVectorSha256,modelRevision:query.modelRevision,
  ordinalChecksum:input.identity.ordinalChecksum,results,qualification:'CPU_REENCODED_DIAGNOSTIC_ONLY',
  canonicalAuthority:false,productionAdmission:false,trainingEligible:false,writesPerformed:false};
writeFileSync('.tmp/review/wave48-same-model-64-v1.json',JSON.stringify(report,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({rows:results.length,modelRevision:query.modelRevision}));
