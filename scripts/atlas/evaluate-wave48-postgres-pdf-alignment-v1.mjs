import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { buildBm25CorpusReferenceV1, scoreBm25QueriesV1 } from './sparse/lib/bm25-corpus-reference-v1.mjs';
const dir = '.tmp/review/wave48-postgresql-pdf-v4';
const chunks = readFileSync(dir + '/chunks.ndjson', 'utf8').trimEnd().split('\n').map(JSON.parse);
const sha = b => createHash('sha256').update(b).digest('hex');
const pdfReceipt = JSON.parse(readFileSync(dir + '/receipt.json', 'utf8'));
// Page bytes are supplied separately so source verification never relies on reconstructed padding.
const pages = JSON.parse(readFileSync(dir + '/page-readback.json', 'utf8'));
const docs = chunks.map((c, ordinal) => {
  const page = Buffer.from(pages[c.page], 'base64'), digest = sha(page);
  if (sha(page.subarray(c.startByte,c.endByte)) !== c.sha256) throw Error('PAGE_SPAN_DIGEST');
  return { candidateId: 'pdf:' + c.page + ':' + c.startByte, sourceRef: 'postgresql_18_A4.pdf#page=' + c.page,
    sourceRevision: 'sha256:' + digest, workspaceRevision: 'sha256:' + pdfReceipt.sourceSha256, ordinal,
    byteStart: c.startByte, byteEnd: c.endByte, text: c.text, sourceBytes: page, contentSha256: c.sha256 };
});
const queries = ['How does CREATE INDEX CONCURRENTLY work?', 'How do multicolumn indexes use leading columns?',
  'How do transactions handle serialization failures?', 'How does EXPLAIN ANALYZE report execution?',
  'How do PostgreSQL full text search indexes work?'];
const index = buildBm25CorpusReferenceV1(docs);
const scores = scoreBm25QueriesV1(index, queries, { topK: 10 });
const report = { schema: 'atlas.wave48.postgres-pdf-bm25.v1', corpusChecksum: index.receiptSha256,
  coordinateSpace: 'EXTRACTED_PAGE_UTF8', workspaceBinding: 'LOCAL_PDF_SNAPSHOT_ONLY_NOT_ADMITTED',
  queries: scores.map((s,i) => ({ query: queries[i], top: s.scores.map(x => ({
    ordinal:x.ordinal, page: chunks[x.ordinal].page, score:x.score, sha256: chunks[x.ordinal].sha256 })) })),
  canonicalAuthority:false, productionAdmission:false };
writeFileSync(dir + '/bm25.json', JSON.stringify(report,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({queries:queries.length, chunks:docs.length}));
