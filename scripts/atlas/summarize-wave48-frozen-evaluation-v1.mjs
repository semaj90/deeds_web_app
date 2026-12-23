import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
const sha=b=>createHash('sha256').update(b).digest('hex');
const base='.tmp/review/';
const files=['wave48-frozen-eg2-diagnostic-v2.json','wave48-frozen-bm25-diagnostic-v2.json','wave48-frozen-rrf-diagnostic-v1.json','wave48-frozen-feature-diagnostic-v3.json','wave48-frozen-graph-diagnostic-v1.json'];
const raw=files.map(f=>readFileSync(base+f)), [dense,sparse,rrf,features,graph]=raw.map(JSON.parse);
if (![sparse,rrf,features].every(r=>r.corpusSha256===dense.corpusSha256 && r.querySha256===dense.querySha256)) throw Error('IDENTITY_MISMATCH');
const queries=readFileSync(base+'wave48-evaluation-cohorts-v4-queries.ndjson','utf8').trimEnd().split(/\r?\n/).map(JSON.parse);
const positives=queries.filter(q=>q.expectedCandidateIds.length);
const byKind={};
for (const kind of new Set(queries.map(q=>q.queryKind))) {
  const indices=queries.filter(q=>q.queryKind===kind && q.expectedCandidateIds.length).map(q=>q.ordinal);
  const metrics={};
  for (const [name,lane] of [['eg2',dense],['bm25',sparse],['rrf',rrf]]) {
    const ranks=indices.map(i=>lane.results[i].reciprocalRank);
    metrics[name]=ranks.length?{hitAt10:ranks.filter(r=>r>0).length/ranks.length,mrrAt10:ranks.reduce((a,b)=>a+b,0)/ranks.length}:null;
  }
  byKind[kind]={queries:queries.filter(q=>q.queryKind===kind).length,positive:indices.length,metrics};
}
const masks={};
for (const r of features.rows) {
  if (r.values.length!==13 || r.maskU16<0 || r.maskU16>0x1fff || r.values.some((v,i)=>!Number.isFinite(v) || (!(r.maskU16&(1<<i)) && v!==0))) throw Error('FEATURE_MASK');
  masks[r.maskU16]=(masks[r.maskU16]??0)+1;
}
const report={schema:'atlas.wave48.frozen-evaluation-summary.v1',corpusSha256:dense.corpusSha256,querySha256:dense.querySha256,
  artifacts:Object.fromEntries(files.map((f,i)=>[f,sha(raw[i])])),positiveQueries:positives.length,
  overall:Object.fromEntries([['eg2',dense],['bm25',sparse],['rrf',rrf]].map(([name,r])=>[name,{hitAt10:r.hitAt10,mrrAt10:r.mrrAt10}])),
  byKind,featureRows:features.rows.length,maskCounts:masks,graphQueries:graph.queries.length,
  graphMaxParityError:Math.max(...graph.queries.flatMap(q=>Object.values(q.parityErrors))),
  labels:'PROVISIONAL_SOURCE_MATCH',negativeAbstentionMeasured:false,graphAdmission:false,
  canonicalAuthority:false,productionAdmission:false,trainingEligible:false};
writeFileSync(base+'wave48-frozen-evaluation-summary-v1.json',JSON.stringify(report,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({overall:report.overall,maskCounts:masks,graphQueries:report.graphQueries}));
