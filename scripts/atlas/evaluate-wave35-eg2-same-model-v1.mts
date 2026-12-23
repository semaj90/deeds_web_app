import { readFileSync, writeFileSync, realpathSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve, relative, isAbsolute } from 'node:path';
import { createEmbeddingGemma2Onnx8094ExecutorV1, EG2_VERIFIED_8094_MANIFEST_SHA256 } from '../../sveltekit-frontend/src/lib/server/atlas/embedding/embeddinggemma2-challenger-executor-v1.js';
import { encodeCodeRetrievalQuery, encodeRetrievalDocument, projectEmbeddingGemmaMrlV1 } from '../../sveltekit-frontend/src/lib/server/atlas/embedding/embeddinggemma-task-representation-v1.js';
import { cosineV1 } from './lib/eg2-ranking-diagnostic-math-v1.mjs';

const sha = (b: string | Buffer) => createHash('sha256').update(b).digest('hex');
const read = (p: string) => readFileSync(p);
const json = (b: Buffer) => JSON.parse(b.toString('utf8').replace(/^\uFEFF/, ''));
const root = realpathSync('.');
function source(p: string) {
  const path = realpathSync(resolve(root, p)), rel = relative(root, path);
  if (rel.startsWith('..') || isAbsolute(rel)) throw Error('SOURCE_SCOPE');
  return read(path);
}
const cohortRaw = read('.tmp/review/lineage-query-replay-v10.json');
const cohort = json(cohortRaw);
const inputRaw = read('.tmp/review/wave35-eg2-projection-input-v1.json');
const input = json(inputRaw);
const board = json(read('.tmp/review/wave35-current-program-v2.json'));
const task = board.tasks.find((t: any) => t.taskKey === 'parent-atlas-openspec-task-triage-pipeline:41');
if (!task || task.state !== 'OPEN' || cohort.corpusManifest.length !== 64 || input.rows.length !== 64) throw Error('SCOPE_INVALID');
const taskBytes = source(task.source);
if ('sha256:' + sha(taskBytes) !== board.source.sourceFileHashes[task.source] ||
    taskBytes.toString('utf8').split(/\r?\n/)[task.line - 1]?.trim().replace(/^[-*]\s*\[[ xX]\]\s*/, '') !== task.text) throw Error('TASK_SOURCE_DRIFT');
const members = new Map<string, any>(cohort.corpusManifest.map((m: any) => [m.canonicalId, m]));
const docs = input.rows.map((r: any) => {
  const m = members.get(r.canonicalId), bytes = source(r.sourceRef);
  if (!m || m.sourceRef !== r.sourceRef || m.sourceRevision !== r.sourceRevision ||
      m.workspaceRevision !== r.workspaceRevision || 'sha256:' + sha(bytes) !== r.sourceRevision ||
      sha(bytes.subarray(m.byteStart, m.byteEnd)) !== m.contentSha256 || sha(r.text) !== m.contentSha256)
    throw Error('DOCUMENT_BINDING');
  return r;
});
if (new Set(docs.map((r: any) => r.canonicalId)).size !== 64) throw Error('DUPLICATE_ID');
const health = await fetch('http://127.0.0.1:8094/health', { signal: AbortSignal.timeout(5000) }).then(r => r.json()) as any;
if (JSON.stringify(health.providers) !== '["CPUExecutionProvider"]' ||
    JSON.stringify(health.requested_providers) !== '["CPUExecutionProvider"]') throw Error('CPU_ONLY_REQUIRED');
const executor = createEmbeddingGemma2Onnx8094ExecutorV1({
  artifactManifestSha256: EG2_VERIFIED_8094_MANIFEST_SHA256,
  fetchImpl: (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(30000) })
});
const query = await executor.embedNative768(encodeCodeRetrievalQuery(task.text).formattedText);
const dimensions = [768, 512, 256, 128] as const;
const queries = dimensions.map(d => Array.from(projectEmbeddingGemmaMrlV1(query.vector, d)));
const rows = [];
for (const doc of docs) {
  const formatted = encodeRetrievalDocument(doc.text, doc.sourceRef);
  const encoded = await executor.embedNative768(formatted.formattedText);
  if (encoded.modelRevision !== query.modelRevision) throw Error('CPU_MODEL_DRIFT');
  const cosines = Object.fromEntries(dimensions.map((d, i) =>
    ['eg2_' + d + '_cos', cosineV1(queries[i], Array.from(projectEmbeddingGemmaMrlV1(encoded.vector, d)))]));
  rows.push({ canonicalId: doc.canonicalId, sourceRef: doc.sourceRef, sourceRevision: doc.sourceRevision,
    workspaceRevision: doc.workspaceRevision, inputSha256: formatted.formattedTextChecksum,
    documentVectorSha256: encoded.workerVectorSha256, cosines });
}
const report = { schema: 'atlas.wave35.eg2-same-model-diagnostic.v1', taskKey: task.taskKey,
  querySha256: sha(task.text), queryVectorSha256: query.workerVectorSha256, queryModelRevision: query.modelRevision,
  documentModelRevision: query.modelRevision, cohortSha256: sha(cohortRaw), inputSha256: sha(inputRaw),
  ordinalChecksum: cohort.ordinalChecksum, rows, qualification: 'DIAGNOSTIC_ONLY_CPU_REEMBEDDED_DOCUMENTS',
  canonicalAuthority: false, productionAdmission: false, trainingEligible: false, persistentWrites: false };
writeFileSync('.tmp/review/wave35-eg2-same-model-diagnostic-v1.json', JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({ rows: rows.length, modelRevision: query.modelRevision, qualification: report.qualification }));
