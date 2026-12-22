import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { resolve, relative, isAbsolute } from 'node:path';
import { createHash } from 'node:crypto';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl, REPO_ROOT } from './connection-config.mjs';
import { encodeRetrievalDocument, encodeCodeRetrievalQuery } from '../../sveltekit-frontend/src/lib/server/atlas/embedding/embeddinggemma-task-representation-v1.js';
import { createEmbeddingGemma2Onnx8094ExecutorV1 } from '../../sveltekit-frontend/src/lib/server/atlas/embedding/embeddinggemma2-challenger-executor-v1.js';
import { cosineV1 } from './lib/eg2-ranking-diagnostic-math-v1.mjs';
import { buildBm25CorpusReferenceV1, scoreBm25QueriesV1 } from './sparse/lib/bm25-corpus-reference-v1.mjs';
import { qualifyNormalizedLineEndingSpanV1, verifyNormalizedLineEndingSpanReadbackV1 } from './lib/chunk-source-span-v1.mjs';

const sha = (b: string | Buffer) => createHash('sha256').update(b).digest('hex');
const read = (p: string) => readFileSync(p);
const root = realpathSync(REPO_ROOT);
function source(p: string) {
  const absolute = realpathSync(resolve(root, p)), rel = relative(root, absolute);
  if (rel.startsWith('..') || isAbsolute(rel)) throw Error('SOURCE_SCOPE');
  return read(absolute);
}
const dir = '.tmp/atlas/wave35-openspec-triage-repair-v2';
const proposal = JSON.parse(read(dir + '/receipt.json').toString());
const board = JSON.parse(read('.tmp/review/wave35-current-program-v2.json').toString());
const task = board.tasks.find((t: any) => t.taskKey === proposal.taskKey);
if (!task || task.state !== 'OPEN' || 'sha256:' + sha(source(task.source)) !== board.source.sourceFileHashes[task.source]) throw Error('TASK_STALE');
const corpusBytes = read('.tmp/review/wave35-structural-corpus-v1.json');
const corpus = JSON.parse(corpusBytes.toString());
if (corpus.rows.length !== 2048 || sha(JSON.stringify(corpus.rows)) !== corpus.rowsSha256) throw Error('CORPUS_INVALID');
const docs = corpus.rows.map((r: any) => {
  const bytes = source(r.sourceRef), part = bytes.subarray(r.byteStart, r.byteEnd);
  if ('sha256:' + sha(bytes) !== r.sourceRevision || sha(part) !== r.contentSha256) throw Error('CORPUS_SOURCE_DRIFT');
  return { candidateId: r.rowId, ordinal: r.ordinal, sourceRef: r.sourceRef, sourceRevision: r.sourceRevision,
    workspaceRevision: r.workspaceRevision, byteStart: r.byteStart, byteEnd: r.byteEnd,
    contentSha256: r.contentSha256, sourceBytes: bytes, text: part.toString('utf8') };
});
const index = buildBm25CorpusReferenceV1(docs);
const lexical = scoreBm25QueriesV1(index, [task.text], { topK: 10 })[0];
const cohortBytes = read('.tmp/review/lineage-query-replay-v10.json');
const cohort = JSON.parse(cohortBytes.toString().replace(/^\uFEFF/, ''));
const db = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)) });
await db.connect();
const denseDocs: any[] = [];
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await db.query("SET LOCAL statement_timeout = '8s'");
  const { rows } = await db.query(`SELECT c.id,c.chunk_id,c.source_ref,c.source_revision,c.workspace_revision,c.content,
    e.input_sha256,e.model_revision,e.embedding_fp32::text AS vector
    FROM public.codebase_chunk_index c JOIN public.codebase_chunk_eg2_embeddings e ON e.source_id=c.id
    WHERE c.id=ANY($1::uuid[]) AND e.representation_id='semantic_768_eg2_trt_rtx_v1'
      AND e.input_truncated IS FALSE AND e.embedding_fp32 IS NOT NULL`, [cohort.corpusManifest.map((r: any) => r.rowId)]);
  const byId = new Map(rows.map((r: any) => [r.id, r]));
  if (rows.length !== 64 || byId.size !== 64) throw Error('VECTOR_JOIN_AMBIGUOUS');
  for (const m of cohort.corpusManifest) {
    const r: any = byId.get(m.rowId), bytes = source(m.sourceRef);
    if (!r || r.chunk_id !== m.canonicalId || r.source_ref !== m.sourceRef || r.source_revision !== m.sourceRevision ||
        r.workspace_revision !== m.workspaceRevision || sha(r.content) !== m.contentSha256 || 'sha256:' + sha(bytes) !== r.source_revision ||
        encodeRetrievalDocument(r.content, r.source_ref).formattedTextChecksum !== r.input_sha256) throw Error('VECTOR_SOURCE_BINDING');
    const span = qualifyNormalizedLineEndingSpanV1({ sourceBytes: bytes, chunkContent: r.content, sourceRef: r.source_ref });
    if (span.status !== 'BYTE_MATCH_NOT_ADMITTED' || !verifyNormalizedLineEndingSpanReadbackV1({ descriptor: span,
      sourceBytes: bytes, chunkBytes: Buffer.from(r.content), expectedSourceRef: r.source_ref, expectedSourceRevision: r.source_revision }).verified) throw Error('SPAN_INVALID');
    const vector = JSON.parse(r.vector);
    if (vector.length !== 768 || !vector.every(Number.isFinite)) throw Error('VECTOR_INVALID');
    denseDocs.push({ id: m.canonicalId, sourceRef: m.sourceRef, sourceRevision: m.sourceRevision, model: r.model_revision, vector });
  }
  await db.query('ROLLBACK');
} finally { await db.end(); }
if (new Set(denseDocs.map(d => d.model)).size !== 1) throw Error('MIXED_MODELS');
const executor = createEmbeddingGemma2Onnx8094ExecutorV1({ artifactManifestSha256: 'ddb234314f18df88f8997f1d252e2b673c14a9ced053b601af23319ea49ee996',
  fetchImpl: (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(30000) }) });
const formatted = encodeCodeRetrievalQuery(task.text);
const query = await executor.embedNative768(formatted.formattedText);
const dense = denseDocs.map(d => ({ candidateId: d.id, sourceRef: d.sourceRef, sourceRevision: d.sourceRevision,
  cosine: cosineV1(Array.from(query.vector), d.vector) })).sort((a,b) => b.cosine - a.cosine || a.candidateId.localeCompare(b.candidateId)).slice(0, 10);
const receipt = { schema: 'atlas.wave35.triage-retrieval.v2', taskKey: task.taskKey, querySha256: sha(task.text),
  corpusSha256: sha(corpusBytes), denseCohortSha256: sha(cohortBytes), queryVectorSha256: query.workerVectorSha256,
  queryModelRevision: query.modelRevision, documentModelRevision: denseDocs[0].model,
  lexicalIndexRevision: index.weightingRevision, lexical: lexical.scores, dense,
  graph: [], graphRefusal: 'NO_ADMITTED_CURRENT_GRAPH', qualification: 'DIAGNOSTIC_DIFFERENT_COHORTS_AND_MODEL_REVISIONS',
  productionAdmission: false, persistentWrites: 0 };
writeFileSync(dir + '/retrieval.json', JSON.stringify(receipt, null, 2) + '\n');
console.log(JSON.stringify({ lexical: receipt.lexical.length, dense: dense.length, graph: 0 }));
