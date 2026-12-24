import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';

const base = '.tmp/review/wave48-postgresql-local-index-v1';
const read = name => JSON.parse(readFileSync(base + '/' + name, 'utf8'));
const sha = b => createHash('sha256').update(b).digest('hex');
const dense = read('eg2-full-receipt-v1.json');
const sparse = read('bm25-full-v1.json');
assert.equal(dense.chunkPayloadSha256, sparse.chunkPayloadSha256);
const chunks = readFileSync(base + '/chunks.ndjson', 'utf8').trimEnd().split('\n').map(JSON.parse);
const evaluations = dense.evaluations.map((d, i) => {
  const s = sparse.evaluations[i];
  assert.equal(d.query, s.query);
  assert.equal(d.weakLabelAnchor, s.weakLabelAnchor);
  const scores = new Map();
  for (const lane of [d.top, s.top]) lane.forEach((hit, rank) => {
    assert.equal(chunks[hit.ordinal].contentSha256, hit.sha256);
    scores.set(hit.ordinal, (scores.get(hit.ordinal) ?? 0) + 1 / (60 + rank + 1));
  });
  const top = [...scores].map(([ordinal, score]) => ({ordinal, score, sha256:chunks[ordinal].contentSha256}))
    .sort((a,b) => b.score-a.score || a.ordinal-b.ordinal).slice(0,10);
  const gains = top.map(h => Number(chunks[h.ordinal].text.toLowerCase().includes(d.weakLabelAnchor.toLowerCase())));
  const ideal = Array.from({length:Math.min(10,d.relevant)}, (_,j) => 1/Math.log2(j+2)).reduce((a,b)=>a+b,0);
  return {query:d.query, weakLabelAnchor:d.weakLabelAnchor, relevant:d.relevant, top,
    recallAt10:gains.reduce((a,b)=>a+b,0)/d.relevant,
    ndcgAt10:gains.reduce((a,g,j)=>a+g/Math.log2(j+2),0)/ideal};
});
const result = {schema:'atlas.wave48.pdf-rrf-evaluation.v1', chunkPayloadSha256:dense.chunkPayloadSha256,
  method:'RRF_K60_TOP10_PER_LANE', labelStatus:'WEAK_KEYWORD_ANCHORS', evaluations,
  canonicalAuthority:false, productionAdmission:false, trainingEligible:false};
writeFileSync(base + '/rrf-full-v1.json', JSON.stringify(result,null,2)+'\n', {flag:'wx'});
console.log(JSON.stringify({queries:evaluations.length, meanNdcg:evaluations.reduce((a,x)=>a+x.ndcgAt10,0)/evaluations.length,
  meanRecall:evaluations.reduce((a,x)=>a+x.recallAt10,0)/evaluations.length, sha256:sha(JSON.stringify(result))}));
