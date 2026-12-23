import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
const sha = b=>createHash('sha256').update(b).digest('hex');
const base='.tmp/review/';
const read=n=>readFileSync(base+n);
const corpus=JSON.parse(read('wave48-frozen-enriched-v4.json'));
const denseRaw=read('wave48-frozen-eg2-diagnostic-v2.json'), sparseRaw=read('wave48-frozen-bm25-diagnostic-v1.json');
const dense=JSON.parse(denseRaw), sparse=JSON.parse(sparseRaw);
if (dense.corpusSha256!==corpus.payloadSha256 || sparse.corpusSha256!==corpus.payloadSha256 ||
    dense.querySha256!==sparse.querySha256 || dense.ordinalEpoch!==sparse.ordinalEpoch || dense.results.length!==sparse.results.length) throw Error('LANE_BINDING');
const queries=read('wave48-evaluation-cohorts-v4-queries.ndjson').toString().trimEnd().split(/\r?\n/).map(JSON.parse);
const results=dense.results.map((d,i)=>{
  const s=sparse.results[i], q=queries[i];
  if (d.ordinal!==s.ordinal || d.ordinal!==q.ordinal) throw Error('QUERY_ORDER');
  const votes=new Map();
  for (const [lane,ids] of [['eg2',d.top],['bm25',s.top]]) {
    const seen=new Set();
    ids.forEach((id,rank)=>{if(seen.has(id)) throw Error('DUPLICATE_LANE'); seen.add(id);
      const v=votes.get(id)??{candidateId:id,score:0,lanes:{}};
      v.score+=1/(60+rank+1); v.lanes[lane]=rank+1; votes.set(id,v);});
  }
  const top=[...votes.values()].sort((a,b)=>b.score-a.score || a.candidateId.localeCompare(b.candidateId)).slice(0,10);
  const rank=top.findIndex(v=>q.expectedCandidateIds.includes(v.candidateId));
  return {ordinal:i,kind:q.queryKind,top,hitAt10:q.expectedCandidateIds.length?rank>=0:null,reciprocalRank:rank<0?0:1/(rank+1)};
});
const positive=results.filter(r=>r.hitAt10!==null);
const report={schema:'atlas.frozen-rrf-diagnostic.v1',corpusSha256:corpus.payloadSha256,querySha256:dense.querySha256,
  ordinalEpoch:corpus.ordinalEpoch,denseSha256:sha(denseRaw),sparseSha256:sha(sparseRaw),k:60,
  hitAt10:positive.filter(r=>r.hitAt10).length/positive.length,mrrAt10:positive.reduce((n,r)=>n+r.reciprocalRank,0)/positive.length,
  results,labelStatus:'PROVISIONAL_SOURCE_MATCH',negativeAbstentionMeasured:false,productionAdmission:false,trainingEligible:false};
writeFileSync(base+'wave48-frozen-rrf-diagnostic-v1.json',JSON.stringify(report)+'\n',{flag:'wx'});
console.log(JSON.stringify({hitAt10:report.hitAt10,mrrAt10:report.mrrAt10}));
