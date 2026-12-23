import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { createEmbeddingGemma2Onnx8094ExecutorV1, EG2_VERIFIED_8094_MANIFEST_SHA256 } from '../../sveltekit-frontend/src/lib/server/atlas/embedding/embeddinggemma2-challenger-executor-v1.js';
import { encodeCodeRetrievalQuery, encodeRetrievalDocument } from '../../sveltekit-frontend/src/lib/server/atlas/embedding/embeddinggemma-task-representation-v1.js';
const root = '.tmp/review/';
const read = (p: string) => readFileSync(root + p);
const sha = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');
const json = (b: Buffer) => JSON.parse(b.toString('utf8').replace(/^\uFEFF/, ''));
const raw = read('wave35-eg2-same-model-diagnostic-v1.json'), report = json(raw);
const input = read('wave35-eg2-projection-input-v1.json'), cohort = read('lineage-query-replay-v10.json');
assert.equal(sha(input), report.inputSha256);
assert.equal(sha(cohort), report.cohortSha256);
const task = json(read('wave35-current-program-v2.json')).tasks.find((t: any) => t.taskKey === report.taskKey);
assert.ok(task);
assert.equal(sha(task.text), report.querySha256);
const health = await fetch('http://127.0.0.1:8094/health', { signal: AbortSignal.timeout(5000) }).then(r => r.json()) as any;
assert.deepEqual(health.providers, ['CPUExecutionProvider']);
assert.deepEqual(health.requested_providers, ['CPUExecutionProvider']);
const executor = createEmbeddingGemma2Onnx8094ExecutorV1({
  artifactManifestSha256: EG2_VERIFIED_8094_MANIFEST_SHA256,
  fetchImpl: (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(30000) })
});
const query = await executor.embedNative768(encodeCodeRetrievalQuery(task.text).formattedText);
assert.equal(query.workerVectorSha256, report.queryVectorSha256);
assert.equal(query.modelRevision, report.queryModelRevision);
assert.equal(query.modelRevision, report.documentModelRevision);
const docs = new Map<string, any>(json(input).rows.map((r: any) => [r.canonicalId, r]));
assert.equal(docs.size, 64);
assert.equal(new Set(report.rows.map((r: any) => r.canonicalId)).size, 64);
let maxError = 0;
for (const row of report.rows) {
  const doc: any = docs.get(row.canonicalId);
  assert.ok(doc);
  const formatted = encodeRetrievalDocument(doc.text, doc.sourceRef);
  assert.equal(formatted.formattedTextChecksum, row.inputSha256);
  const encoded = await executor.embedNative768(formatted.formattedText);
  assert.equal(encoded.modelRevision, query.modelRevision);
  assert.equal(encoded.workerVectorSha256, row.documentVectorSha256);
  for (const dim of [768, 512, 256, 128]) {
    // Cosine of prefixes independently checks the normalized-prefix calculation.
    let dot = 0, q2 = 0, d2 = 0;
    for (let i = 0; i < dim; i++) {
      dot += query.vector[i] * encoded.vector[i];
      q2 += query.vector[i] ** 2;
      d2 += encoded.vector[i] ** 2;
    }
    const error = Math.abs(dot / Math.sqrt(q2 * d2) - row.cosines['eg2_' + dim + '_cos']);
    assert.ok(Number.isFinite(error) && error < 1e-6, 'DENSE_SCORE_MISMATCH');
    maxError = Math.max(maxError, error);
  }
}
const result = { schema: 'atlas.wave35.same-model-dense-readback.v1', inputSha256: sha(raw),
  rows: 64, checkedScores: 256, maxError, vectorDigestsMatched: true,
  canonicalDocumentVectorsVerified: false, productionAdmission: false, writesPerformed: false };
writeFileSync(root + 'wave35-same-model-dense-readback-v1.json', JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify(result));
