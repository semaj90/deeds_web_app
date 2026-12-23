import { readFileSync, writeFileSync, realpathSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve, relative, isAbsolute } from 'node:path';
import { createEmbeddingGemma2Onnx8094ExecutorV1, EG2_VERIFIED_8094_MANIFEST_SHA256 } from '../../sveltekit-frontend/src/lib/server/atlas/embedding/embeddinggemma2-challenger-executor-v1.js';
import { encodeCodeRetrievalQuery, encodeRetrievalDocument, projectEmbeddingGemmaMrlV1 } from '../../sveltekit-frontend/src/lib/server/atlas/embedding/embeddinggemma-task-representation-v1.js';
import { cosineV1 } from './lib/eg2-ranking-diagnostic-math-v1.mjs';

const sha = (b: string | Buffer) => createHash('sha256').update(b).digest('hex');
const read = (p: string) => readFileSync('.tmp/review/' + p);
const docRaw = read('wave35-eg2-projection-input-v1.json'), docs = JSON.parse(docRaw.toString()).rows;
const priorRaw = read('wave35-eg2-same-model-diagnostic-v1.json'), prior = JSON.parse(priorRaw.toString());
const queryRaw = read('wave35-task-evaluation-proposals-v1.json'), queries = JSON.parse(queryRaw.toString()).queries;
const cohortRaw = read('lineage-query-replay-v10.json'), cohort = JSON.parse(cohortRaw.toString().replace(/^\uFEFF/, ''));
if (docs.length !== 64 || queries.length !== 500 || new Set(queries.map((q: any)=>q.taskKey)).size !== 500 ||
    prior.inputSha256 !== sha(docRaw) || prior.cohortSha256 !== sha(cohortRaw)) throw Error('INPUT_BINDING');
const root = realpathSync('.');
function source(p: string) {
  const path = realpathSync(resolve(root,p)), rel = relative(root,path);
  if (rel.startsWith('..') || isAbsolute(rel)) throw Error('SOURCE_SCOPE');
  return readFileSync(path);
}
const members = new Map<string,any>(cohort.corpusManifest.map((r: any)=>[r.canonicalId,r]));
for (const doc of docs) {
  const row: any = members.get(doc.canonicalId), bytes = source(doc.sourceRef);
  if (!row || row.sourceRef !== doc.sourceRef || row.sourceRevision !== doc.sourceRevision ||
      'sha256:'+sha(bytes) !== doc.sourceRevision || sha(bytes.subarray(row.byteStart,row.byteEnd)) !== row.contentSha256 ||
      sha(doc.text) !== row.contentSha256) throw Error('DOCUMENT_SOURCE');
}
for (const q of queries) if (sha(q.query) !== q.querySha256 || sha(source(q.source)) !== q.sourceSha256)
  throw Error('QUERY_SOURCE');
const health: any = await fetch('http://127.0.0.1:8094/health', {signal:AbortSignal.timeout(5000)}).then(r=>r.json());
if (JSON.stringify(health.providers) !== '["CPUExecutionProvider"]' ||
    JSON.stringify(health.requested_providers) !== '["CPUExecutionProvider"]') throw Error('CPU_ONLY_REQUIRED');
const executor = createEmbeddingGemma2Onnx8094ExecutorV1({artifactManifestSha256:EG2_VERIFIED_8094_MANIFEST_SHA256,
  fetchImpl:(url,init)=>fetch(url,{...init,signal:AbortSignal.timeout(30000)})});
const dims = [768,512,256,128] as const, vectors: number[][][] = [];
const priorDocs = new Map<string,any>(prior.rows.map((r:any)=>[r.canonicalId,r]));
for (const doc of docs) {
  const encoded = await executor.embedNative768(encodeRetrievalDocument(doc.text,doc.sourceRef).formattedText);
  const witness: any = priorDocs.get(doc.canonicalId);
  if (encoded.modelRevision !== prior.documentModelRevision || encoded.workerVectorSha256 !== witness?.documentVectorSha256)
    throw Error('DOCUMENT_VECTOR_DRIFT');
  vectors.push(dims.map(d=>Array.from(projectEmbeddingGemmaMrlV1(encoded.vector,d))));
}
const results: any[] = [];
for (const q of queries) {
  const encoded = await executor.embedNative768(encodeCodeRetrievalQuery(q.query).formattedText);
  if (encoded.modelRevision !== prior.documentModelRevision) throw Error('QUERY_MODEL_DRIFT');
  const ranking = dims.map((d,j)=>{
    const query = Array.from(projectEmbeddingGemmaMrlV1(encoded.vector,d));
    return docs.map((doc: any,i: number)=>({id:doc.canonicalId, score:cosineV1(query,vectors[i][j])}))
      .sort((a: any,b: any)=>b.score-a.score || Buffer.compare(Buffer.from(a.id),Buffer.from(b.id))).slice(0,10);
  });
  const baseline = new Set(ranking[0].map((r:any)=>r.id));
  results.push({taskKey:q.taskKey,querySha256:q.querySha256,vectorSha256:encoded.workerVectorSha256,
    top10:ranking,overlap:ranking.map(list=>list.filter((r:any)=>baseline.has(r.id)).length / 10)});
  if (results.length % 100 === 0) console.log(JSON.stringify({completed:results.length}));
}
const report = {schema:'atlas.wave35.same-model-tournament.v2', status:'DIAGNOSTIC_COMPLETE',
  modelRevision:prior.documentModelRevision, cohortSha256:sha(cohortRaw), documentInputSha256:sha(docRaw),
  documentReceiptSha256:sha(priorRaw), queriesSha256:sha(queryRaw), dimensions:dims, corpusSize:64, queryCount:500,
  meanNeighborRecallAt10:dims.map((_,i)=>results.reduce((sum,r)=>sum+r.overlap[i],0)/results.length),
  relevanceMetrics:null, reviewedLabels:false, canonicalDocumentVectorsVerified:false,
  productionAdmission:false, writesPerformed:false, results};
writeFileSync('.tmp/review/wave35-same-model-tournament-v2.json',JSON.stringify(report,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({queries:500,meanNeighborRecallAt10:report.meanNeighborRecallAt10}));
