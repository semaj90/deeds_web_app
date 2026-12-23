import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { REPO_ROOT } from './connection-config.mjs';
import { readContainedSourceBytesV1 } from './lib/eg2-write-authority-guard-v1.mjs';
import { qualifyChunkSourceSpanV1 } from './lib/chunk-source-span-v1.mjs';
import { cosineV1 } from './lib/eg2-ranking-diagnostic-math-v1.mjs';
import { encodeRetrievalDocument, encodeCodeRetrievalQuery, projectEmbeddingGemmaMrlV1 } from '../../sveltekit-frontend/src/lib/server/atlas/embedding/embeddinggemma-task-representation-v1.js';
import { createEmbeddingGemma2Onnx8094ExecutorV1, EG2_VERIFIED_8094_MANIFEST_SHA256 } from '../../sveltekit-frontend/src/lib/server/atlas/embedding/embeddinggemma2-challenger-executor-v1.js';
const sha = (v: string | Buffer) => createHash('sha256').update(v).digest('hex');
const raw = readFileSync('.tmp/review/wave35-rebind-query-observations-v2.json');
const obs = JSON.parse(raw);
const board = JSON.parse(readFileSync('.tmp/review/wave35-current-program-v2.json', 'utf8'));
const task = board.tasks.find((t: any) => t.taskKey === obs.taskKey);
if (!task || task.state !== 'OPEN' || sha(task.text) !== obs.querySha256 || obs.observations.length !== 33)
  throw Error('QUERY_SCOPE');
const taskBytes = readContainedSourceBytesV1(REPO_ROOT, task.source);
if ('sha256:' + sha(taskBytes) !== board.source.sourceFileHashes[task.source] ||
    taskBytes.toString('utf8').split(/\r?\n/)[task.line-1]?.trim().replace(/^[-*]\s*\[[ xX]\]\s*/, '') !== task.text)
  throw Error('TASK_SOURCE_DRIFT');
const docs = obs.observations.map((o: any) => {
  const bytes = readContainedSourceBytesV1(REPO_ROOT, o.sourceRef);
  const text = bytes.subarray(o.startByte, o.endByte).toString('utf8');
  const span = qualifyChunkSourceSpanV1({sourceBytes:bytes,chunkContent:text,sourceRef:o.sourceRef,
    startByte:o.startByte,endByte:o.endByte});
  if (span.status !== 'BYTE_MATCH_NOT_ADMITTED' || span.sourceRevision !== o.sourceRevision ||
      sha(text) !== o.contentSha256 || encodeRetrievalDocument(text,o.sourceRef).formattedTextChecksum !== o.inputSha256)
    throw Error('DOCUMENT_SOURCE_DRIFT');
  return { o, formatted: encodeRetrievalDocument(text,o.sourceRef) };
});
if (new Set(docs.map((d: any) => d.o.candidateId)).size !== 33) throw Error('DUPLICATE');
const health = await fetch('http://127.0.0.1:8094/health',{signal:AbortSignal.timeout(5000)}).then(r=>r.json()) as any;
if (JSON.stringify(health.providers) !== '["CPUExecutionProvider"]' ||
    JSON.stringify(health.requested_providers) !== '["CPUExecutionProvider"]') throw Error('CPU_ONLY_REQUIRED');
const executor = createEmbeddingGemma2Onnx8094ExecutorV1({artifactManifestSha256:EG2_VERIFIED_8094_MANIFEST_SHA256,
  fetchImpl:(url,init)=>fetch(url,{...init,signal:AbortSignal.timeout(30000)})});
const query = await executor.embedNative768(encodeCodeRetrievalQuery(task.text).formattedText);
const dims = [768,512,256,128] as const;
const q = dims.map(d=>Array.from(projectEmbeddingGemmaMrlV1(query.vector,d)));
const results = [];
for (const {o,formatted} of docs) {
  const doc = await executor.embedNative768(formatted.formattedText);
  if (doc.modelRevision !== query.modelRevision || doc.modelRevision !== obs.queryModelRevision) throw Error('MODEL_DRIFT');
  results.push({candidateId:o.candidateId,sourceRevision:o.sourceRevision,workspaceRevision:o.targetWorkspaceRevision,
    inputSha256:o.inputSha256,documentVectorSha256:doc.workerVectorSha256,
    cosines:Object.fromEntries(dims.map((d,i)=>['eg2_'+d+'_cos',cosineV1(q[i],Array.from(projectEmbeddingGemmaMrlV1(doc.vector,d)))]))});
}
const report = {schema:'atlas.wave35.rebind-same-model.v1', taskKey:task.taskKey, querySha256:obs.querySha256,
  queryVectorSha256:query.workerVectorSha256, queryModelRevision:query.modelRevision,
  documentModelRevision:query.modelRevision, observationSha256:sha(raw), results,
  qualification:'DIAGNOSTIC_ONLY_CPU_REENCODED_DOCUMENTS', canonicalAuthority:false,productionAdmission:false,
  trainingEligible:false,writesPerformed:false};
writeFileSync('.tmp/review/wave35-rebind-same-model-v1.json',JSON.stringify(report,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({rows:results.length,model:query.modelRevision,qualification:report.qualification}));
