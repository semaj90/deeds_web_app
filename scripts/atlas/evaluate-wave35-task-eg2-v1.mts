import { createHash } from 'node:crypto';
import { readFileSync, realpathSync, writeFileSync, renameSync } from 'node:fs';
import { resolve, relative, isAbsolute } from 'node:path';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl, REPO_ROOT } from './connection-config.mjs';
import { qualifyNormalizedLineEndingSpanV1, verifyNormalizedLineEndingSpanReadbackV1 } from './lib/chunk-source-span-v1.mjs';
import { encodeRetrievalDocument, encodeCodeRetrievalQuery, projectEmbeddingGemmaMrlV1 } from '../../sveltekit-frontend/src/lib/server/atlas/embedding/embeddinggemma-task-representation-v1.js';
import { createEmbeddingGemma2Onnx8094ExecutorV1 } from '../../sveltekit-frontend/src/lib/server/atlas/embedding/embeddinggemma2-challenger-executor-v1.js';
import { cosineV1 } from './lib/eg2-ranking-diagnostic-math-v1.mjs';

const sha = (b: string | Buffer) => createHash('sha256').update(b).digest('hex');
const read = (p: string) => readFileSync(p);
const cohortBytes = read('.tmp/review/lineage-query-replay-v10.json');
const queryBytes = read('.tmp/review/wave35-task-evaluation-proposals-v1.json');
const cohort = JSON.parse(cohortBytes.toString('utf8').replace(/^\uFEFF/, ''));
const queries = JSON.parse(queryBytes.toString('utf8')).queries;
if (cohort.corpusManifest.length !== 64 || queries.length !== 500 ||
    new Set(queries.map((q: any) => q.taskKey)).size !== 500) throw Error('INPUT_COUNTS');
const root = realpathSync(REPO_ROOT);
function sourceBytes(path: string) {
  const absolute = realpathSync(resolve(root, path)), rel = relative(root, absolute);
  if (rel.startsWith('..') || isAbsolute(rel)) throw Error('SOURCE_OUTSIDE_REPO');
  return read(absolute);
}
for (const q of queries) {
  if (sha(q.query) !== q.querySha256 || sha(sourceBytes(q.source)) !== q.sourceSha256 ||
      q.query.length > 1000) throw Error('QUERY_SOURCE_MISMATCH:' + q.taskKey);
}
const db = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)) });
const docs: any[] = [];
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const { rows } = await db.query(`SELECT c.id,c.chunk_id,c.source_ref,c.source_revision,c.workspace_revision,
    c.content,e.input_sha256,e.model_revision,e.embedding_fp32::text AS vector
    FROM public.codebase_chunk_index c JOIN public.codebase_chunk_eg2_embeddings e ON e.source_id=c.id
    WHERE c.id=ANY($1::uuid[]) AND e.representation_id='semantic_768_eg2_trt_rtx_v1'
      AND e.input_truncated IS FALSE AND e.embedding_fp32 IS NOT NULL`,
    [cohort.corpusManifest.map((r: any) => r.rowId)]);
  const byId = new Map(rows.map((r: any) => [r.id, r]));
  if (rows.length !== 64 || byId.size !== 64) throw Error('AMBIGUOUS_VECTOR_JOIN');
  for (const m of cohort.corpusManifest) {
    const r: any = byId.get(m.rowId);
    if (!r || r.chunk_id !== m.canonicalId || r.source_ref !== m.sourceRef ||
        r.source_revision !== m.sourceRevision || r.workspace_revision !== m.workspaceRevision ||
        sha(r.content) !== m.contentSha256 ||
        encodeRetrievalDocument(r.content, r.source_ref).formattedTextChecksum !== r.input_sha256) throw Error('DOCUMENT_BINDING');
    const bytes = sourceBytes(r.source_ref);
    const span = qualifyNormalizedLineEndingSpanV1({ sourceBytes: bytes, chunkContent: r.content, sourceRef: r.source_ref });
    if ('sha256:' + sha(bytes) !== r.source_revision || span.status !== 'BYTE_MATCH_NOT_ADMITTED' ||
        !verifyNormalizedLineEndingSpanReadbackV1({ descriptor: span, sourceBytes: bytes,
          chunkBytes: Buffer.from(r.content), expectedSourceRef: r.source_ref,
          expectedSourceRevision: r.source_revision }).verified) throw Error('SOURCE_SPAN_MISMATCH');
    const vector = JSON.parse(r.vector);
    if (vector.length !== 768 || !vector.every(Number.isFinite)) throw Error('VECTOR_INVALID');
    docs.push({ id: m.canonicalId, sourceRevision: m.sourceRevision, vector, model: r.model_revision });
  }
  await db.query('ROLLBACK');
} finally { await db.end(); }
if (new Set(docs.map(d => d.model)).size !== 1) throw Error('MIXED_DOCUMENT_MODELS');
const executor = createEmbeddingGemma2Onnx8094ExecutorV1({
  artifactManifestSha256: 'ddb234314f18df88f8997f1d252e2b673c14a9ced053b601af23319ea49ee996',
  fetchImpl: (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(30000) })
});
const results: any[] = [];
const dimensions = [768, 512, 256, 128] as const;
const documentProjections = docs.map(d => dimensions.map(dim => Array.from(projectEmbeddingGemmaMrlV1(d.vector, dim))));
const output = '.tmp/review/wave35-task-eg2-mrl-diagnostic-v2.json';
const started = Date.now();
for (const q of queries) {
  const formatted = encodeCodeRetrievalQuery(q.query);
  const response = await executor.embedNative768(formatted.formattedText);
  const queryProjections = dimensions.map(dim => Array.from(projectEmbeddingGemmaMrlV1(response.vector, dim)));
  const observations = docs.map((d, i) => ({ candidateId: d.id, sourceRevision: d.sourceRevision,
    cosines: Object.fromEntries(dimensions.map((dim, j) =>
      ['eg2_' + dim + '_cos', cosineV1(queryProjections[j], documentProjections[i][j])])) }));
  const ranking = observations.map(d => ({ candidateId: d.candidateId, sourceRevision: d.sourceRevision,
    cosine: d.cosines.eg2_768_cos }))
    .sort((a, b) => b.cosine - a.cosine || a.candidateId.localeCompare(b.candidateId)).slice(0, 10);
  results.push({ taskKey: q.taskKey, taskRevision: q.taskRevision, querySha256: q.querySha256,
    formattedQuerySha256: formatted.formattedTextChecksum, workerVectorSha256: response.workerVectorSha256,
    queryModelRevision: response.modelRevision, ranking, observations, relevanceLabels: null });
  if (results.length % 25 === 0 || results.length === queries.length) {
    const report = { schema: 'atlas.wave35.task-eg2-mrl-diagnostic.v2', status: results.length === queries.length ? 'COMPLETE_DIAGNOSTIC' : 'IN_PROGRESS',
      cohortSha256: sha(cohortBytes), queriesSha256: sha(queryBytes), ordinalChecksum: cohort.ordinalChecksum,
      documentModelRevision: docs[0].model, documentRepresentationId: 'semantic_768_eg2_trt_rtx_v1',
      qualification: 'CPU_QUERY_TRT_DOCUMENT_DIAGNOSTIC', corpusSize: docs.length,
      queryCount: results.length, expectedQueries: queries.length, elapsedMs: Date.now() - started,
      relevanceMetrics: null, independentlyReviewed: false, workspaceAdmitted: false,
      productionAdmission: false, writesPerformed: false, results };
    writeFileSync(output + '.tmp', JSON.stringify(report, null, 2) + '\n');
    renameSync(output + '.tmp', output);
    console.log(JSON.stringify({ completed: results.length, elapsedMs: report.elapsedMs }));
  }
}
