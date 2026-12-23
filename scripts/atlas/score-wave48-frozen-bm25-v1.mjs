import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { buildBm25CorpusReferenceV1, scoreBm25QueriesV1 } from './sparse/lib/bm25-corpus-reference-v1.mjs';
const sha = b => createHash('sha256').update(b).digest('hex');
const read = p => readFileSync(p);
const lines = b => b.toString('utf8').trimEnd().split(/\r?\n/).map(JSON.parse);
const raw=read('.tmp/review/wave48-frozen-enriched-v4.ndjson');
const manifest=JSON.parse(read('.tmp/review/wave48-frozen-enriched-v4.json'));
const cohort=JSON.parse(read('.tmp/review/wave48-evaluation-cohorts-v4.json'));
const qraw=read('.tmp/review/wave48-evaluation-cohorts-v4-queries.ndjson');
if (sha(raw)!==manifest.payloadSha256 || sha(qraw)!==cohort.hashes.queries || cohort.corpusSha256!==sha(raw)) throw Error('CORPUS_BINDING');
const pages=new Map(lines(read('.tmp/review/wave48-postgresql-local-index-v1/pages.ndjson')).map(p=>[p.page,Buffer.from(p.text)]));
const rows=lines(raw), queries=lines(qraw);
const docs=rows.map(r=>{
  const bytes=r.coordinateSpace==='PDF_PAGE_TEXT_UTF8_BYTES'?pages.get(r.page):read(r.sourceRef);
  // The isolated reference index uses the frozen corpus checksum as its snapshot
  // identity. It does not claim an admitted workspace revision.
  return {candidateId:r.candidateId,sourceRef:r.page?`${r.sourceRef}#page=${r.page}`:r.sourceRef,
    sourceRevision:'sha256:'+sha(bytes),workspaceRevision:'sha256:'+sha(raw),ordinal:r.ordinal,
    byteStart:r.startByte,byteEnd:r.endByte,text:r.text,contentSha256:r.contentSha256,sourceBytes:bytes};
});
const started=performance.now(), index=buildBm25CorpusReferenceV1(docs);
const scores=scoreBm25QueriesV1(index,queries.map(q=>q.query),{topK:10});
const results=scores.map((s,i)=>{
  const q=queries[i], scored=s.scores.filter(r=>r.score>0), top=scored.map(r=>r.candidateId);
  const rank=top.findIndex(id=>q.expectedCandidateIds.includes(id));
  return {ordinal:q.ordinal,kind:q.queryKind,top,scores:scored.map(r=>({candidateId:r.candidateId,score:r.score})),reciprocalRank:rank<0?0:1/(rank+1),
    hitAt10:q.expectedCandidateIds.length?rank>=0:null};
});
const positive=results.filter(r=>r.hitAt10!==null);
const report={schema:'atlas.frozen-bm25-diagnostic.v1',corpusSha256:sha(raw),querySha256:sha(qraw),
  ordinalEpoch:manifest.ordinalEpoch,indexChecksum:index.receiptSha256,workspaceAdmission:false,
  positiveQueries:positive.length,hitAt10:positive.filter(r=>r.hitAt10).length/positive.length,
  mrrAt10:positive.reduce((n,r)=>n+r.reciprocalRank,0)/positive.length,elapsedMs:Math.round(performance.now()-started),
  results,labelStatus:'PROVISIONAL_SOURCE_MATCH',negativeAbstentionMeasured:false,
  canonicalAuthority:false,productionAdmission:false,trainingEligible:false};
writeFileSync('.tmp/review/wave48-frozen-bm25-diagnostic-v2.json',JSON.stringify(report)+'\n',{flag:'wx'});
console.log(JSON.stringify({hitAt10:report.hitAt10,mrrAt10:report.mrrAt10,elapsedMs:report.elapsedMs}));
