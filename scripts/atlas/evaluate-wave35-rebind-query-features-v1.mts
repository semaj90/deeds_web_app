import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import pg from 'pg';
import { REPO_ROOT, loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';
import { readContainedSourceBytesV1 } from './lib/eg2-write-authority-guard-v1.mjs';
import { qualifyChunkSourceSpanV1 } from './lib/chunk-source-span-v1.mjs';
import { buildBm25CorpusReferenceV1, scoreBm25QueriesV1 } from './sparse/lib/bm25-corpus-reference-v1.mjs';
import { cosineV1 } from './lib/eg2-ranking-diagnostic-math-v1.mjs';
import { encodeRetrievalDocument, encodeCodeRetrievalQuery, projectEmbeddingGemmaMrlV1 } from '../../sveltekit-frontend/src/lib/server/atlas/embedding/embeddinggemma-task-representation-v1.js';
import { createEmbeddingGemma2Onnx8094ExecutorV1 } from '../../sveltekit-frontend/src/lib/server/atlas/embedding/embeddinggemma2-challenger-executor-v1.js';
const sha = (v: string | Buffer) => createHash('sha256').update(v).digest('hex');
const read = (p: string) => readFileSync(p);
const reviewBytes = read('.tmp/review/wave35-packet-rebind-review-v1.json');
const review = JSON.parse(reviewBytes).reviews;
const historyBytes = read('.tmp/review/wave35-historical-chunk-reuse-v2.json');
const board = JSON.parse(read('.tmp/review/wave35-current-program-v2.json').toString());
const task = board.tasks.find((t: any) => t.taskKey === 'parent-atlas-openspec-task-triage-pipeline:41');
if (!task || task.state !== 'OPEN' || review.length !== 5) throw Error('SCOPE_INVALID');
const members = review.flatMap((r: any) => r.members.map((m: any) => ({ ...m,
  sourceRef: r.sourceRef, sourceRevision: r.sourceRevision, workspaceRevision: r.target.workspaceRevision })));
if (members.length !== 33 || new Set(members.map((m: any) => m.chunkRowId)).size !== 33) throw Error('MEMBER_SCOPE');
const db = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv()), connectionTimeoutMillis: 5000 });
await db.connect();
let rows: any[];
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await db.query("SET LOCAL statement_timeout='15s'");
  const state = (await db.query("SELECT current_database() db,current_setting('transaction_read_only') ro")).rows[0];
  if (state.db !== 'legal_ai_db' || state.ro !== 'on') throw Error('READ_ONLY_REQUIRED');
  rows = (await db.query(`SELECT c.id::text,c.chunk_id,c.content,c.relative_path,c.source_revision,
    e.representation_id,e.model_revision,e.input_sha256,e.input_truncated,e.embedding_fp32::text vector
    FROM public.codebase_chunk_index c JOIN public.codebase_chunk_eg2_embeddings e ON e.source_id=c.id
    WHERE c.id=ANY($1::uuid[]) AND e.representation_id='semantic_768_eg2_trt_rtx_v1' LIMIT 34`,
    [members.map((m: any) => m.chunkRowId)])).rows;
  await db.query('ROLLBACK');
} finally { try { await db.query('ROLLBACK'); } finally { await db.end(); } }
if (rows.length !== 33 || new Set(rows.map(r => r.id)).size !== 33 ||
    new Set(rows.map(r => r.model_revision)).size !== 1) throw Error('VECTOR_COHORT');
const byId = new Map(rows.map(r => [r.id, r]));
const docs = members.map((m: any, ordinal: number) => {
  const r = byId.get(m.chunkRowId);
  if (!r || r.chunk_id !== m.canonicalChunkId || r.source_revision !== m.sourceRevision ||
      r.input_truncated !== false || encodeRetrievalDocument(r.content, r.relative_path).formattedTextChecksum !== r.input_sha256)
    throw Error('SOURCE_BINDING');
  const bytes = readContainedSourceBytesV1(REPO_ROOT, m.sourceRef);
  const s = qualifyChunkSourceSpanV1({ sourceBytes: bytes, chunkContent: r.content, sourceRef: m.sourceRef });
  if (s.status !== 'BYTE_MATCH_NOT_ADMITTED' || s.sourceRevision !== m.sourceRevision) throw Error('SPAN_BINDING');
  const vector = JSON.parse(r.vector);
  if (vector.length !== 768 || !vector.every(Number.isFinite)) throw Error('VECTOR_INVALID');
  return { candidateId: r.chunk_id, sourceRef: m.sourceRef, sourceRevision: m.sourceRevision,
    workspaceRevision: m.workspaceRevision, ordinal, byteStart: s.startByte, byteEnd: s.endByte,
    text: r.content, sourceBytes: bytes, startByte: s.startByte, endByte: s.endByte,
    contentSha256: sha(r.content), vector,
    modelRevision: r.model_revision, inputSha256: r.input_sha256 };
});
const index = buildBm25CorpusReferenceV1(docs);
const lexical = new Map(scoreBm25QueriesV1(index, [task.text])[0].scores.map((s: any) => [s.candidateId, s.score]));
const executor = createEmbeddingGemma2Onnx8094ExecutorV1({
  artifactManifestSha256: 'ddb234314f18df88f8997f1d252e2b673c14a9ced053b601af23319ea49ee996',
  fetchImpl: (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(30000) })
});
const q = await executor.embedNative768(encodeCodeRetrievalQuery(task.text).formattedText);
const dims = [768,512,256,128] as const;
const queries = dims.map(d => Array.from(projectEmbeddingGemmaMrlV1(q.vector,d)));
const observations = docs.map(d => ({ candidateId: d.candidateId, sourceRevision: d.sourceRevision,
  sourceRef: d.sourceRef, startByte: d.startByte, endByte: d.endByte,
  targetWorkspaceRevision: d.workspaceRevision, contentSha256: d.contentSha256, inputSha256: d.inputSha256,
  cosines: Object.fromEntries(dims.map((dim,i) => ['eg2_' + dim + '_cos',
    cosineV1(queries[i], Array.from(projectEmbeddingGemmaMrlV1(d.vector,dim)))])),
  bm25: lexical.get(d.candidateId) ?? null }));
const report = { schema: 'atlas.wave35.rebind-query-observations.v1', taskKey: task.taskKey,
  querySha256: sha(task.text), queryVectorSha256: q.workerVectorSha256, queryModelRevision: q.modelRevision,
  documentModelRevision: docs[0].modelRevision, reviewSha256: sha(reviewBytes), historySha256: sha(historyBytes),
  lexicalRevision: index.weightingRevision, observations, qualification: 'DIAGNOSTIC_ONLY',
  workspaceAdmission: false, graphAdmission: false, productionAdmission: false, writesPerformed: false };
writeFileSync('.tmp/review/wave35-rebind-query-observations-v2.json', JSON.stringify(report,null,2)+'\n', {flag:'wx'});
console.log(JSON.stringify({ candidates: observations.length, sameModelRevision: q.modelRevision === docs[0].modelRevision }));
