import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { formatEg2DocumentInputV1 } from './lib/eg2-rechunk-plan-v1.mjs';
import { validateEmbeddingResponseV1 } from './lib/eg2-reembed-batch-v1.mjs';

const sha = x => createHash('sha256').update(x).digest('hex');
const dir = '.tmp/review/openspec-task-clusters-v2';
const bmBytes = readFileSync(`${dir}/bm25-canary-v2.json`);
const bm = JSON.parse(bmBytes);
const raw = readFileSync('docs/reports/openspec-all-tasks-export-v1.ndjson');
if (sha(raw) !== bm.inputSha256) throw Error('EXPORT_DIGEST_MISMATCH');
const tasks = new Map(raw.toString().trim().split(/\r?\n/).map(JSON.parse).map(r => [r.taskId, r]));
const docs = bm.documents;
if (!Array.isArray(docs) || !docs.length || docs.length > 64 || new Set(docs.map(d => d.candidateId)).size !== docs.length || bm.rejected.length) throw Error('CANARY_COHORT_INVALID');
for (const d of docs) {
  const task = tasks.get(d.candidateId);
  if (!task || task.sourceRef !== d.sourceRef || task.sourceSha256 !== d.sourceRevision) throw Error('TASK_IDENTITY_MISMATCH');
  const bytes = readFileSync(task.sourceRef);
  if (`sha256:${sha(bytes)}` !== task.sourceSha256 || bytes.subarray(d.byteStart, d.byteEnd).toString() !== task.text) throw Error('SOURCE_BINDING_MISMATCH');
}
const health = await fetch('http://127.0.0.1:8094/health', { signal: AbortSignal.timeout(5000) }).then(r => r.json());
if (health.status !== 'ok' || health.ownership !== 'EXPERIMENT' || health.provider_mode !== 'cpu' ||
    !health.artifact_manifest_sha256 || !health.worker_source_sha256 || !health.instance_id) throw Error('CPU_WORKER_UNQUALIFIED');
const inputs = [...docs.map(d => formatEg2DocumentInputV1(d.sourceRef, tasks.get(d.candidateId).text)),
  ...bm.rankings.map(r => `task: search result | query: ${r.query}`)];
const vectors = [];
for (let i = 0; i < inputs.length; i += Math.min(4, health.max_batch)) {
  const batch = inputs.slice(i, i + Math.min(4, health.max_batch));
  const response = await fetch('http://127.0.0.1:8094/embed', { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ texts: batch, dims: [768], reject_over_context: true,
      expected_artifact_manifest_sha256: health.artifact_manifest_sha256,
      expected_worker_source_sha256: health.worker_source_sha256, expected_instance_id: health.instance_id }), signal: AbortSignal.timeout(60000) });
  if (!response.ok) throw Error(`EMBED_HTTP_${response.status}`);
  const payload = await response.json();
  if (payload.instance_id !== health.instance_id || payload.artifact_manifest_sha256 !== health.artifact_manifest_sha256 ||
      payload.worker_source_sha256 !== health.worker_source_sha256 || payload.model_id !== health.model_id ||
      payload.input_sha256?.some((x, j) => x !== sha(batch[j])) || payload.input_sha256?.length !== batch.length) throw Error('EMBED_LINEAGE_MISMATCH');
  vectors.push(...validateEmbeddingResponseV1(payload, batch.length, batch.map(() => false), health.max_tokens));
}
const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
const rankings = bm.rankings.map((r, i) => ({ query: r.query,
  hits: docs.map((d, j) => ({ candidateId: d.candidateId, sourceRef: d.sourceRef, score: dot(vectors[j], vectors[docs.length + i]) }))
    .sort((a, b) => b.score - a.score || a.candidateId.localeCompare(b.candidateId)) }));
const report = { schema: 'atlas.openspec-task-eg2-canary.v1', inputSha256: bm.inputSha256, orderedTaskIds: docs.map(d => d.candidateId),
  modelId: health.model_id, artifactManifestSha256: health.artifact_manifest_sha256, workerSourceSha256: health.worker_source_sha256,
  bm25ArtifactSha256: sha(bmBytes), inputDigests: inputs.map(sha), rankings, scope: 'BOUNDED_SHARED_TASK_COHORT', canonicalAuthority: false, writesPerformed: false };
const output = `${dir}/eg2-canary-v2.json`;
writeFileSync(output, JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ rows: docs.length, queries: rankings.length, output, sha256: sha(readFileSync(output)) }));
