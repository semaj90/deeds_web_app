import { readFileSync, writeFileSync, realpathSync } from 'node:fs';
import { resolve, relative, isAbsolute } from 'node:path';
import { createHash } from 'node:crypto';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';
import { encodeCodeRetrievalQuery, encodeRetrievalDocument, projectEmbeddingGemmaMrlV1 } from '../../sveltekit-frontend/src/lib/server/atlas/embedding/embeddinggemma-task-representation-v1.js';
import { createEmbeddingGemma2Onnx8094ExecutorV1 } from '../../sveltekit-frontend/src/lib/server/atlas/embedding/embeddinggemma2-challenger-executor-v1.js';
import { cosineV1 } from './lib/eg2-ranking-diagnostic-math-v1.mjs';

const sha = (b: string | Buffer) => createHash('sha256').update(b).digest('hex');
const read = (p: string) => readFileSync(p);
const cohortRaw = read('.tmp/review/lineage-query-replay-v10.json');
const cohort = JSON.parse(cohortRaw.toString('utf8').replace(/^\uFEFF/, ''));
const inputRaw = read('.tmp/review/wave35-eg2-projection-input-v1.json');
const input = JSON.parse(inputRaw.toString());
const board = JSON.parse(read('.tmp/review/wave35-current-program-v2.json').toString());
const task = board.tasks.find((t: any) => t.taskKey === 'parent-atlas-openspec-task-triage-pipeline:41');
const root = realpathSync('.');
function source(p: string) {
  const path = realpathSync(resolve(root, p)), rel = relative(root, path);
  if (rel.startsWith('..') || isAbsolute(rel)) throw Error('SOURCE_SCOPE');
  return read(path);
}
if (!task || task.state !== 'OPEN' || cohort.corpusManifest.length !== 64 || input.rows.length !== 64) throw Error('SCOPE_INVALID');
const taskBytes = source(task.source);
if ('sha256:' + sha(taskBytes) !== board.source.sourceFileHashes[task.source] ||
    taskBytes.toString('utf8').split(/\r?\n/)[task.line - 1]?.trim().replace(/^[-*]\s*\[[ xX]\]\s*/, '') !== task.text) throw Error('TASK_SOURCE_DRIFT');
const members = new Map(cohort.corpusManifest.map((m: any) => [m.canonicalId, m]));
const docs = input.rows.map((r: any) => {
  const m: any = members.get(r.canonicalId), bytes = source(r.sourceRef);
  if (!m || m.sourceRef !== r.sourceRef || m.sourceRevision !== r.sourceRevision || m.workspaceRevision !== r.workspaceRevision ||
      'sha256:' + sha(bytes) !== r.sourceRevision || sha(bytes.subarray(m.byteStart, m.byteEnd)) !== m.contentSha256 ||
      sha(Buffer.from(r.text)) !== m.contentSha256) throw Error('DOCUMENT_BINDING');
  return { ...m, text: r.text };
});
if (new Set(docs.map((d: any) => d.canonicalId)).size !== 64) throw Error('DUPLICATE_ID');
const db = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)), connectionTimeoutMillis: 5000 });
const vectors = new Map<string, number[]>();
let model = '';
await db.connect();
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
  for (const m of docs) {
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
const query = await executor.embedNative768(encodeCodeRetrievalQuery(task.text).formattedText);
const dims = [768, 512, 256, 128] as const;
const queries = dims.map(d => Array.from(projectEmbeddingGemmaMrlV1(query.vector, d)));
const rows = [];
for (const d of docs) {
  const encoded = await executor.embedNative768(encodeRetrievalDocument(d.text, d.sourceRef).formattedText);
  if (encoded.modelRevision !== query.modelRevision) throw Error('CPU_MODEL_DRIFT');
  const stored = vectors.get(d.canonicalId)!;
  const cpu = Array.from(encoded.vector);
  const scores = dims.map((dim, i) => ({ dimension: dim,
    stored: cosineV1(queries[i], Array.from(projectEmbeddingGemmaMrlV1(stored, dim))),
    cpu: cosineV1(queries[i], Array.from(projectEmbeddingGemmaMrlV1(cpu, dim))) }));
  rows.push({ candidateId: d.canonicalId, sourceRevision: d.sourceRevision, inputSha256: encodeRetrievalDocument(d.text, d.sourceRef).formattedTextChecksum,
    documentCosine: cosineV1(cpu, stored), cpuVectorSha256: encoded.workerVectorSha256, scores });
}
const metrics = dims.map((dimension, i) => {
  const top = (lane: 'stored' | 'cpu') => [...rows].sort((a, b) => b.scores[i][lane] - a.scores[i][lane] || a.candidateId.localeCompare(b.candidateId)).slice(0, 10).map(r => r.candidateId);
  const storedTop = top('stored'), cpuTop = top('cpu');
  return { dimension, recallAt10AgainstStored: cpuTop.filter(id => storedTop.includes(id)).length / 10,
    maxQueryScoreDifference: Math.max(...rows.map(r => Math.abs(r.scores[i].stored - r.scores[i].cpu))), storedTop, cpuTop };
});
const report = { schema: 'atlas.wave35.eg2-cpu-trt-parity.v1', taskKey: task.taskKey, querySha256: sha(task.text),
  cohortSha256: sha(cohortRaw), inputSha256: sha(inputRaw), ordinalChecksum: cohort.ordinalChecksum,
  queryVectorSha256: query.workerVectorSha256, cpuModelRevision: query.modelRevision, storedModelRevision: model,
  rows, metrics, minDocumentCosine: Math.min(...rows.map(r => r.documentCosine)),
  qualification: 'DIAGNOSTIC_SINGLE_QUERY_CPU_VS_TRT_DOCUMENTS', canonicalAuthority: false, productionAdmission: false };
writeFileSync('.tmp/review/wave35-eg2-cpu-trt-parity-v1.json', JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ rows: rows.length, minDocumentCosine: report.minDocumentCosine, recall: metrics.map(m => [m.dimension, m.recallAt10AgainstStored]) }));
