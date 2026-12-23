import { readFileSync, writeFileSync, realpathSync } from 'node:fs';
import { resolve, relative, isAbsolute } from 'node:path';
import { createHash } from 'node:crypto';
import { encodeCodeRetrievalQuery, projectEmbeddingGemmaMrlV1 } from '../../sveltekit-frontend/src/lib/server/atlas/embedding/embeddinggemma-task-representation-v1.js';
import { createEmbeddingGemma2Onnx8094ExecutorV1 } from '../../sveltekit-frontend/src/lib/server/atlas/embedding/embeddinggemma2-challenger-executor-v1.js';
import { cosineV1 } from './lib/eg2-ranking-diagnostic-math-v1.mjs';
import { buildBm25CorpusReferenceV1, scoreBm25QueriesV1 } from './sparse/lib/bm25-corpus-reference-v1.mjs';

const sha = (b: string | Buffer) => createHash('sha256').update(b).digest('hex');
const read = (p: string) => readFileSync(p);
const cohortRaw = read('.tmp/review/lineage-query-replay-v10.json');
const cohort = JSON.parse(cohortRaw.toString('utf8').replace(/^\uFEFF/, ''));
const inputRaw = read('.tmp/review/wave35-eg2-projection-input-v1.json');
const input = JSON.parse(inputRaw.toString());
const board = JSON.parse(read('.tmp/review/wave35-current-program-v2.json').toString());
const task = board.tasks
  .find((t: any) => t.taskKey === 'parent-atlas-openspec-task-triage-pipeline:41');
if (!task || task.state !== 'OPEN' || cohort.corpusManifest.length !== 64 || input.rows.length !== 64) throw Error('SCOPE_INVALID');
const root = realpathSync('.');
const source = (p: string) => { const path = realpathSync(resolve(root, p)), rel = relative(root, path);
  if (rel.startsWith('..') || isAbsolute(rel)) throw Error('SOURCE_SCOPE'); return read(path); };
if ('sha256:' + sha(source(task.source)) !== board.source.sourceFileHashes[task.source] ||
    source(task.source).toString('utf8').split(/\r?\n/)[task.line - 1]?.trim().replace(/^[-*]\s*\[[ xX]\]\s*/, '') !== task.text)
  throw Error('TASK_SOURCE_DRIFT');
const members = new Map(cohort.corpusManifest.map((m: any) => [m.canonicalId, m]));
const docs = input.rows.map((r: any) => {
  const m: any = members.get(r.canonicalId), bytes = source(r.sourceRef);
  if (!m || m.sourceRef !== r.sourceRef || m.sourceRevision !== r.sourceRevision || m.workspaceRevision !== r.workspaceRevision ||
      'sha256:' + sha(bytes) !== r.sourceRevision || sha(bytes.subarray(m.byteStart, m.byteEnd)) !== m.contentSha256 ||
      sha(Buffer.from(r.text)) !== m.contentSha256) throw Error('DOCUMENT_BINDING');
  return { candidateId: r.canonicalId, canonicalId: r.canonicalId, ordinal: m.ordinal, sourceRef: r.sourceRef,
    sourceRevision: r.sourceRevision, workspaceRevision: r.workspaceRevision, byteStart: m.byteStart, byteEnd: m.byteEnd,
    contentSha256: m.contentSha256, sourceBytes: bytes, text: r.text };
});
if (new Set(docs.map((d: any) => d.canonicalId)).size !== 64) throw Error('DUPLICATE_ID');
const index = buildBm25CorpusReferenceV1(docs);
const lexical = scoreBm25QueriesV1(index, [task.text])[0].scores;
// Reuse the already verified, frozen document vectors' scores only with a fresh query vector.
// The existing projection input does not contain vectors, so resolve them read-only from PG.
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';
import { encodeRetrievalDocument } from '../../sveltekit-frontend/src/lib/server/atlas/embedding/embeddinggemma-task-representation-v1.js';
const db = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)), connectionTimeoutMillis: 5000 });
await db.connect();
const vectors = new Map<string, number[]>();
let model = '';
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await db.query("SET LOCAL statement_timeout = '10s'");
  const rows = (await db.query(`SELECT c.id,c.chunk_id,c.source_ref,c.source_revision,c.workspace_revision,c.content,
    e.input_sha256,e.model_revision,e.embedding_fp32::text AS vector FROM public.codebase_chunk_index c
    JOIN public.codebase_chunk_eg2_embeddings e ON e.source_id=c.id WHERE c.id=ANY($1::uuid[])
    AND e.representation_id='semantic_768_eg2_trt_rtx_v1' AND e.input_truncated IS FALSE AND e.embedding_fp32 IS NOT NULL`,
    [cohort.corpusManifest.map((m: any) => m.rowId)])).rows;
  if (rows.length !== 64 || new Set(rows.map(r => r.model_revision)).size !== 1) throw Error('VECTOR_COHORT');
  const byId = new Map(rows.map(r => [r.id, r]));
  for (const m of cohort.corpusManifest) {
    const r: any = byId.get(m.rowId);
    if (!r || r.chunk_id !== m.canonicalId || r.source_ref !== m.sourceRef || r.source_revision !== m.sourceRevision ||
        r.workspace_revision !== m.workspaceRevision || sha(r.content) !== m.contentSha256 ||
        encodeRetrievalDocument(r.content, r.source_ref).formattedTextChecksum !== r.input_sha256) throw Error('VECTOR_BINDING');
    const v = JSON.parse(r.vector);
    if (v.length !== 768 || !v.every(Number.isFinite)) throw Error('VECTOR_INVALID');
    vectors.set(m.canonicalId, v); model = r.model_revision;
  }
  await db.query('ROLLBACK');
} finally { await db.end(); }
const executor = createEmbeddingGemma2Onnx8094ExecutorV1({ artifactManifestSha256: 'ddb234314f18df88f8997f1d252e2b673c14a9ced053b601af23319ea49ee996',
  fetchImpl: (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(30000) }) });
const q = await executor.embedNative768(encodeCodeRetrievalQuery(task.text).formattedText);
const dims = [768,512,256,128] as const;
const queries = dims.map(d => Array.from(projectEmbeddingGemmaMrlV1(q.vector,d)));
const lexicalById = new Map(lexical.map((s: any) => [s.candidateId,s.score]));
const rows = docs.map((d: any) => {
  const vector = vectors.get(d.canonicalId)!;
  const cosines = Object.fromEntries(dims.map((dim,i) => ['eg2_' + dim + '_cos', cosineV1(queries[i], Array.from(projectEmbeddingGemmaMrlV1(vector,dim)))]));
  return { candidateId: d.canonicalId, sourceRevision: d.sourceRevision, cosines, bm25: lexicalById.get(d.canonicalId) ?? null };
});
const report = { schema: 'atlas.wave35.triage-cohort-observations.v1', taskKey: task.taskKey, querySha256: sha(task.text),
  queryVectorSha256: q.workerVectorSha256, queryModelRevision: q.modelRevision, documentModelRevision: model,
  cohortSha256: sha(cohortRaw), inputSha256: sha(inputRaw), ordinalChecksum: cohort.ordinalChecksum,
  lexicalRevision: index.weightingRevision, rows, qualification: 'CPU_QUERY_TRT_DOCUMENT_DIAGNOSTIC',
  canonicalAuthority: false, productionAdmission: false };
writeFileSync(process.argv[2] ?? '.tmp/review/wave35-triage-cohort-observations-v1.json',
  JSON.stringify(report,null,2)+'\n', {flag:'wx'});
console.log(JSON.stringify({ rows: rows.length, taskKey: task.taskKey, modelCompatible: q.modelRevision === model }));
