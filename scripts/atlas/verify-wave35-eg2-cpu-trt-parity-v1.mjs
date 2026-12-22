import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { encodeRetrievalDocument } from '../../sveltekit-frontend/src/lib/server/atlas/embedding/embeddinggemma-task-representation-v1.js';
const read = p => readFileSync(p);
const sha = b => createHash('sha256').update(b).digest('hex');
const raw = read('.tmp/review/wave35-eg2-cpu-trt-parity-v1.json');
const report = JSON.parse(raw);
const cohortRaw = read('.tmp/review/lineage-query-replay-v10.json');
const cohort = JSON.parse(cohortRaw.toString().replace(/^\uFEFF/, ''));
const inputRaw = read('.tmp/review/wave35-eg2-projection-input-v1.json');
const input = JSON.parse(inputRaw);
assert.equal(report.cohortSha256, sha(cohortRaw));
assert.equal(report.inputSha256, sha(inputRaw));
assert.equal(report.ordinalChecksum, cohort.ordinalChecksum);
assert.equal(report.productionAdmission, false);
assert.equal(report.canonicalAuthority, false);
assert.notEqual(report.cpuModelRevision, report.storedModelRevision);
assert.equal(report.rows.length, 64);
assert.equal(new Set(report.rows.map(r => r.candidateId)).size, 64);
const members = new Map(cohort.corpusManifest.map(m => [m.canonicalId, m]));
const docs = new Map(input.rows.map(r => [r.canonicalId, r]));
for (const r of report.rows) {
  const m = members.get(r.candidateId), d = docs.get(r.candidateId);
  assert.ok(m && d);
  assert.equal(r.sourceRevision, m.sourceRevision);
  assert.equal(r.inputSha256, encodeRetrievalDocument(d.text, d.sourceRef).formattedTextChecksum);
  assert.ok(Number.isFinite(r.documentCosine) && Math.abs(r.documentCosine) <= 1 + 1e-6);
  assert.match(r.cpuVectorSha256, /^sha256:[a-f0-9]{64}$/);
  assert.deepEqual(r.scores.map(s => s.dimension), [768, 512, 256, 128]);
  for (const s of r.scores) assert.ok(Number.isFinite(s.stored) && Number.isFinite(s.cpu));
}
for (const [i, metric] of report.metrics.entries()) {
  const top = key => [...report.rows].sort((a,b) => b.scores[i][key] - a.scores[i][key] || a.candidateId.localeCompare(b.candidateId)).slice(0,10).map(r => r.candidateId);
  const stored = top('stored'), cpu = top('cpu');
  assert.deepEqual(metric.storedTop, stored);
  assert.deepEqual(metric.cpuTop, cpu);
  assert.equal(metric.recallAt10AgainstStored, cpu.filter(id => stored.includes(id)).length / 10);
  assert.equal(metric.maxQueryScoreDifference, Math.max(...report.rows.map(r => Math.abs(r.scores[i].stored - r.scores[i].cpu))));
}
assert.equal(report.minDocumentCosine, Math.min(...report.rows.map(r => r.documentCosine)));
const receipt = { schema: 'atlas.wave35.eg2-cpu-trt-parity-readback.v1', reportSha256: sha(raw), rows: 64,
  metrics: report.metrics.map(({dimension,recallAt10AgainstStored,maxQueryScoreDifference}) => ({dimension,recallAt10AgainstStored,maxQueryScoreDifference})),
  scope: 'INDEPENDENT_RECEIPT_ARITHMETIC_AND_IDENTITY_CHECK', productionAdmission: false };
writeFileSync('.tmp/review/wave35-eg2-cpu-trt-parity-readback-v1.json', JSON.stringify(receipt,null,2)+'\n');
console.log(JSON.stringify(receipt));
