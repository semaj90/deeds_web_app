import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { buildBm25CorpusReferenceV1, scoreBm25QueriesV1 } from './sparse/lib/bm25-corpus-reference-v1.mjs';

const base = '.tmp/review/wave48-postgresql-local-index-v1';
const read = n => readFileSync(base + '/' + n);
const sha = b => createHash('sha256').update(b).digest('hex');
const raw = read('structural-chunk-proposals-v1.ndjson');
const proposal = JSON.parse(read('structural-chunk-receipt-v1.json'));
const dense = JSON.parse(read('structural-eg2-delta-v1.json'));
const original = JSON.parse(read('eg2-full-receipt-v1.json'));
assert.equal(sha(raw), proposal.payloadSha256);
assert.equal(sha(raw), dense.structuralPayloadSha256);
const pages = new Map(read('pages.ndjson').toString('utf8').trimEnd().split('\n')
  .map(JSON.parse).map(p => [p.page, Buffer.from(p.text)]));
const chunks = raw.toString('utf8').trimEnd().split('\n').map(JSON.parse);
const docs = chunks.map(c => {
  const sourceBytes = pages.get(c.page);
  assert.equal(sha(sourceBytes), c.pageSha256);
  return { candidateId:c.candidateId, sourceRef:'pdf:page:'+c.page, sourceRevision:'sha256:'+c.pageSha256,
    workspaceRevision:'sha256:'+proposal.sourceSha256, ordinal:c.ordinal, byteStart:c.startByte,
    byteEnd:c.endByte, text:c.text, contentSha256:c.contentSha256, sourceBytes };
});
const index = buildBm25CorpusReferenceV1(docs);
const scores = scoreBm25QueriesV1(index, original.evaluations.map(e => e.query), {topK:10});
const evaluations = scores.map((s, i) => {
  const prior = original.evaluations[i], semantic = dense.evaluations[i];
  assert.equal(semantic.query, prior.query);
  assert(semantic.completeTop10Bound);
  const sparse = s.scores.map(x => ({ordinal:x.ordinal, score:x.score}));
  const fused = new Map();
  for (const lane of [semantic.top, sparse]) lane.forEach((h, rank) => {
    assert(chunks[h.ordinal]);
    fused.set(h.ordinal, (fused.get(h.ordinal) ?? 0) + 1/(61+rank));
  });
  const rrf = [...fused].map(([ordinal,score]) => ({ordinal,score}))
    .sort((a,b) => b.score-a.score || a.ordinal-b.ordinal).slice(0,10);
  const anchor = prior.weakLabelAnchor.toLowerCase();
  const relevant = chunks.filter(c => c.text.toLowerCase().includes(anchor)).length;
  const ideal = Array.from({length:Math.min(10,relevant)}, (_,j) => 1/Math.log2(j+2)).reduce((a,b)=>a+b,0);
  const measure = top => {
    const gains = top.map(h => Number(chunks[h.ordinal].text.toLowerCase().includes(anchor)));
    return {recallAt10:gains.reduce((a,b)=>a+b,0)/relevant,
      ndcgAt10:gains.reduce((a,g,j)=>a+g/Math.log2(j+2),0)/ideal};
  };
  return {query:prior.query, weakLabelAnchor:prior.weakLabelAnchor, relevant,
    bm25:{top:sparse,...measure(sparse)}, rrf:{top:rrf,...measure(rrf)}};
});
const report = {schema:'atlas.wave48.pdf-structural-hybrid.v1', structuralPayloadSha256:sha(raw),
  denseReceiptSha256:sha(read('structural-eg2-delta-v1.json')), bm25IndexSha256:index.receiptSha256,
  evaluations, labelStatus:'WEAK_KEYWORD_ANCHORS', canonicalAuthority:false,
  productionAdmission:false, trainingEligible:false};
writeFileSync(base+'/structural-hybrid-v1.json', JSON.stringify(report,null,2)+'\n', {flag:'wx'});
console.log(JSON.stringify(Object.fromEntries(['bm25','rrf'].map(l => [l,
  Object.fromEntries(['recallAt10','ndcgAt10'].map(m => [m,
    evaluations.reduce((a,e)=>a+e[l][m],0)/evaluations.length]))]))));
