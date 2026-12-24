import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { buildBm25CorpusReferenceV1, scoreBm25QueriesV1 } from './sparse/lib/bm25-corpus-reference-v1.mjs';
const base = '.tmp/review/wave48-postgresql-local-index-v1';
const sha = b => createHash('sha256').update(b).digest('hex');
const receipt = JSON.parse(readFileSync(base+'/receipt.json'));
const raw = readFileSync(base+'/chunks.ndjson'), pagesRaw = readFileSync(base+'/pages.ndjson');
if (sha(raw) !== receipt.chunkPayloadSha256 || sha(pagesRaw) !== receipt.pagePayloadSha256) throw Error('CORPUS_DIGEST');
const pages = new Map(pagesRaw.toString('utf8').trimEnd().split('\n').map(line => {
  const p = JSON.parse(line), bytes = Buffer.from(p.text);
  if (sha(bytes) !== p.sha256) throw Error('PAGE_DIGEST');
  return [p.page, bytes];
}));
const chunks = raw.toString('utf8').trimEnd().split('\n').map(JSON.parse);
const docs = chunks.map(c => {
  const sourceBytes = pages.get(c.page);
  return { candidateId:c.candidateId, sourceRef:'pdf:page:'+c.page, sourceRevision:'sha256:'+c.pageSha256,
    workspaceRevision:'sha256:'+receipt.sourceSha256, ordinal:c.ordinal,
    byteStart:c.startByte, byteEnd:c.endByte, text:c.text, contentSha256:c.contentSha256, sourceBytes };
});
const queries = [['How does CREATE INDEX CONCURRENTLY work?','CREATE INDEX'],
 ['How do multicolumn indexes use leading columns?','multicolumn index'],
 ['How do transactions handle serialization failures?','serialization failure'],
 ['How does EXPLAIN ANALYZE report execution?','EXPLAIN ANALYZE'],
 ['How do PostgreSQL full text search indexes work?','text search']];
const start = performance.now(), index = buildBm25CorpusReferenceV1(docs);
const scores = scoreBm25QueriesV1(index, queries.map(q=>q[0]), {topK:10});
const evaluations = scores.map((s,i) => {
  const [query,anchor] = queries[i], relevant = chunks.filter(c=>c.text.toLowerCase().includes(anchor.toLowerCase())).length;
  const top = s.scores.map(x=>({ordinal:x.ordinal,page:chunks[x.ordinal].page,score:x.score,sha256:chunks[x.ordinal].contentSha256}));
  const gains = top.map(x=>Number(chunks[x.ordinal].text.toLowerCase().includes(anchor.toLowerCase())));
  const ideal = Array.from({length:Math.min(10,relevant)},(_,j)=>1/Math.log2(j+2)).reduce((a,b)=>a+b,0);
  return {query,weakLabelAnchor:anchor,relevant,top,recallAt10:relevant?gains.reduce((a,b)=>a+b,0)/relevant:null,
    ndcgAt10:ideal?gains.reduce((a,g,j)=>a+g/Math.log2(j+2),0)/ideal:null};
});
const report = {schema:'atlas.wave48.postgres-pdf-full-bm25.v1',sourceSha256:receipt.sourceSha256,
 chunkPayloadSha256:receipt.chunkPayloadSha256,corpusChecksum:index.receiptSha256,
 elapsedMs:performance.now()-start,evaluations,labelStatus:'WEAK_KEYWORD_ANCHORS',
 canonicalAuthority:false,productionAdmission:false,trainingEligible:false};
writeFileSync(base+'/bm25-full-v1.json',JSON.stringify(report,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({chunks:chunks.length,queries:queries.length,elapsedMs:report.elapsedMs}));
