import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';

const read = p => readFileSync('.tmp/review/' + p);
const sha = b => createHash('sha256').update(b).digest('hex');
const raw = read('wave35-same-model-tournament-v2.json'), report = JSON.parse(raw);
const queriesRaw = read('wave35-task-evaluation-proposals-v1.json'), queries = JSON.parse(queriesRaw).queries;
const cohortRaw = read('lineage-query-replay-v10.json');
const cohort = JSON.parse(cohortRaw.toString().replace(/^\uFEFF/, ''));
assert.equal(report.queriesSha256,sha(queriesRaw));
assert.equal(report.cohortSha256,sha(cohortRaw));
assert.equal(report.documentReceiptSha256,sha(read('wave35-eg2-same-model-diagnostic-v1.json')));
assert.equal(report.documentInputSha256,sha(read('wave35-eg2-projection-input-v1.json')));
assert.deepEqual(report.dimensions,[768,512,256,128]);
assert.equal(report.results.length,500);
const ids = new Set(cohort.corpusManifest.map(r=>r.canonicalId));
const totals = [0,0,0,0];
for (const [i,r] of report.results.entries()) {
  assert.equal(r.taskKey,queries[i].taskKey); assert.equal(r.querySha256,sha(queries[i].query));
  assert.match(r.vectorSha256,/^sha256:[a-f0-9]{64}$/); assert.equal(r.top10.length,4);
  const baseline = new Set(r.top10[0].map(h=>h.id));
  for (const [j,ranking] of r.top10.entries()) {
    assert.equal(ranking.length,10); assert.equal(new Set(ranking.map(h=>h.id)).size,10);
    for (const [k,h] of ranking.entries()) {
      assert.ok(ids.has(h.id) && Number.isFinite(h.score) && Math.abs(h.score)<=1.000001);
      if (k) assert.ok(ranking[k-1].score>=h.score);
    }
    const overlap = ranking.filter(h=>baseline.has(h.id)).length / 10;
    assert.equal(r.overlap[j],overlap); totals[j]+=overlap;
  }
}
const means = totals.map(n=>n/500);
for (let i=0;i<4;i++) assert.ok(Math.abs(means[i]-report.meanNeighborRecallAt10[i])<1e-12);
const result={schema:'atlas.wave35.same-model-tournament-readback.v2',reportSha256:sha(raw),queries:500,
  documents:ids.size,dimensions:report.dimensions,meanNeighborRecallAt10:means,
  rankingAndIdentityChecks:true,relevanceMetrics:null,productionAdmission:false};
writeFileSync('.tmp/review/wave35-same-model-tournament-readback-v2.json',JSON.stringify(result,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify(result));
