import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve, relative, isAbsolute } from 'node:path';
import { spawnSync } from 'node:child_process';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl, REPO_ROOT } from './connection-config.mjs';
import { qualifyNormalizedLineEndingSpanV1, verifyNormalizedLineEndingSpanReadbackV1 } from './lib/chunk-source-span-v1.mjs';
import { encodeRetrievalDocument, encodeCodeRetrievalQuery, projectEmbeddingGemmaMrlV1 } from '../../sveltekit-frontend/src/lib/server/atlas/embedding/embeddinggemma-task-representation-v1.ts';
import { createEmbeddingGemma2Onnx8094ExecutorV1 } from '../../sveltekit-frontend/src/lib/server/atlas/embedding/embeddinggemma2-challenger-executor-v1.ts';
import { EMBEDDINGGEMMA2_ONNX_8094_TOKENIZER_SHA256 as tokenizer } from '../../sveltekit-frontend/src/lib/server/atlas/embedding/embeddinggemma2-challenger-executor-v1.ts';
import { cosineV1 } from './lib/eg2-ranking-diagnostic-math-v1.mjs';
import { buildBm25CorpusReferenceV1, scoreBm25QueryV1 } from './sparse/lib/bm25-corpus-reference-v1.mjs';

const sha = (v: string | Buffer) => createHash('sha256').update(v).digest('hex');
const input = JSON.parse(readFileSync('.tmp/review/lineage-query-replay-v10.json', 'utf8'));
const query = 'canonical chunk lineage source revision feature mask';
if (input.querySha256 !== sha(query) || input.corpusManifest.length !== 64) throw Error('FROZEN_INPUT_MISMATCH');
const db = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)) });
const rows: any[] = [];
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const result = await db.query(`SELECT c.id,c.chunk_id,c.source_ref,c.source_revision,c.workspace_revision,
    c.content,c.content_hash,e.input_sha256,e.model_revision,e.embedding_fp32::text AS vector
    FROM public.codebase_chunk_index c JOIN public.codebase_chunk_eg2_embeddings e ON e.source_id=c.id
    WHERE c.id=ANY($1::uuid[]) AND e.representation_id='semantic_768_eg2_trt_rtx_v1'
      AND e.input_truncated IS FALSE AND e.embedding_fp32 IS NOT NULL`, [input.corpusManifest.map((r: any) => r.rowId)]);
  const byId = new Map(result.rows.map((r: any) => [r.id, r]));
  if (byId.size !== 64 || result.rows.length !== 64) throw Error('AMBIGUOUS_VECTOR_JOIN');
  for (const m of input.corpusManifest) {
    const r: any = byId.get(m.rowId);
    if (!r || r.chunk_id !== m.canonicalId || r.source_ref !== m.sourceRef ||
        r.source_revision !== m.sourceRevision || r.workspace_revision !== m.workspaceRevision ||
        sha(r.content) !== m.contentSha256 || encodeRetrievalDocument(r.content, r.source_ref).formattedTextChecksum !== r.input_sha256)
      throw Error('DOCUMENT_BINDING_MISMATCH');
    const rel = relative(REPO_ROOT, resolve(REPO_ROOT, r.source_ref));
    if (rel.startsWith('..') || isAbsolute(rel)) throw Error('SOURCE_OUTSIDE_REPO');
    const bytes = readFileSync(resolve(REPO_ROOT, rel));
    const span = qualifyNormalizedLineEndingSpanV1({sourceBytes: bytes, chunkContent:r.content, sourceRef:r.source_ref});
    if ('sha256:'+sha(bytes) !== r.source_revision || span.status !== 'BYTE_MATCH_NOT_ADMITTED' ||
        !verifyNormalizedLineEndingSpanReadbackV1({descriptor:span,sourceBytes:bytes,chunkBytes:Buffer.from(r.content),
          expectedSourceRef:r.source_ref,expectedSourceRevision:r.source_revision}).verified) throw Error('SOURCE_SPAN_MISMATCH');
    const vector = JSON.parse(r.vector);
    projectEmbeddingGemmaMrlV1(vector, 768);
    rows.push({m, r, vector});
  }
  await db.query('ROLLBACK');
} finally { await db.end(); }
const artifactManifestSha256 = 'ddb234314f18df88f8997f1d252e2b673c14a9ced053b601af23319ea49ee996';
const executor = createEmbeddingGemma2Onnx8094ExecutorV1({artifactManifestSha256,
  fetchImpl: (url, init) => fetch(url, {...init, signal:AbortSignal.timeout(30000)})});
const encoded = encodeCodeRetrievalQuery(query);
const response = await executor.embedNative768(encoded.formattedText);
const dims = [768,512,256,128] as const;
const queryVectors = dims.map(d => projectEmbeddingGemmaMrlV1(response.vector,d));
const observations = rows.map(({m,r,vector}) => ({canonicalId:m.canonicalId, sourceRevision:m.sourceRevision,
  workspaceRevision:m.workspaceRevision, qualification:'DIAGNOSTIC_ONLY', querySha256:sha(query),
  contentSha256:m.contentSha256, inputSha256:r.input_sha256,
  pin:{modelId:'onnx-community/embeddinggemma2-q8:onnx/model_quantized.onnx', artifactManifestSha256,tokenizerSha256:tokenizer},
  cosines:Object.fromEntries(dims.map((d,i) => [`eg2_${d}_cos`,
    cosineV1(Array.from(queryVectors[i]),Array.from(projectEmbeddingGemmaMrlV1(vector,d)))]))}));
// This crosses the CPU-query/TRT-document boundary accepted only as a diagnostic deviation.
const output = {schema:'atlas.wave35-eg2-query-diagnostic.v1',querySha256:sha(query),
  formattedQuerySha256:encoded.formattedTextChecksum, queryVectorSha256:response.workerVectorSha256,
  queryModelRevision:response.modelRevision, documentModelRevisions:[...new Set(rows.map(x=>x.r.model_revision))],
  documentRepresentationId:'semantic_768_eg2_trt_rtx_v1', ordinalChecksum:input.ordinalChecksum,
  qualification:'DIAGNOSTIC_ONLY_CPU_TRT_DEVIATION', observations, productionAdmission:false, writesPerformed:false};
const corpus = buildBm25CorpusReferenceV1(rows.map(({m,r})=>({candidateId:m.rowId,canonicalId:m.canonicalId,
  ordinal:m.ordinal,byteStart:m.byteStart,byteEnd:m.byteEnd,contentSha256:m.contentSha256,sourceBytes:readFileSync(resolve(REPO_ROOT,m.sourceRef)),
  sourceRef:m.sourceRef,sourceRevision:m.sourceRevision,workspaceRevision:m.workspaceRevision,text:r.content})));
const bm25 = new Map(scoreBm25QueryV1(corpus,query).scores.map((s: any)=>[s.candidateId,s.score]));
const projectionInput = {query,rows:rows.map(({m,r},i)=>({canonicalId:m.canonicalId, sourceRef:m.sourceRef,
    sourceRevision:m.sourceRevision,workspaceRevision:m.workspaceRevision,text:r.content,
    sourceSpanBytes:m.byteEnd-m.byteStart,bm25CsrScore:bm25.get(m.rowId),eg2Diagnostic:observations[i]}))};
writeFileSync('.tmp/review/wave35-eg2-projection-input-v1.json',JSON.stringify(projectionInput));
const projected = spawnSync('py',['-3.13','-m','atlas_compute.qualified_rank_feature_projection_v1'],{
  input:JSON.stringify(projectionInput),
  encoding:'utf8',maxBuffer:8*1024*1024,timeout:60000,
  env:{...process.env,PYTHONUTF8:'1',PYTHONPATH:resolve(REPO_ROOT,'python'),CUDA_VISIBLE_DEVICES:''}});
if (projected.status !== 0) throw Error('PROJECTION_REJECTED '+projected.stderr?.slice(-1200));
output['projection'] = JSON.parse(projected.stdout);
writeFileSync('.tmp/review/wave35-eg2-query-diagnostic-v1.json',JSON.stringify(output,null,2)+'\n');
console.log(JSON.stringify({rows:rows.length,model:response.modelRevision,qualification:output.qualification}));
