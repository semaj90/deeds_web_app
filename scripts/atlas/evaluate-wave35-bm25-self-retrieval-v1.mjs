import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { resolve, relative, isAbsolute } from 'node:path';
import { createHash } from 'node:crypto';
import { buildBm25CorpusReferenceV1, scoreBm25QueriesV1 } from './sparse/lib/bm25-corpus-reference-v1.mjs';

const sha = b => createHash('sha256').update(b).digest('hex');
const raw = readFileSync('.tmp/review/wave35-structural-corpus-v1.json');
const manifest = JSON.parse(raw), root = realpathSync('.');
if (manifest.rows.length !== 2048 || sha(JSON.stringify(manifest.rows)) !== manifest.rowsSha256) throw Error('CORPUS_CHECKSUM');
const files = new Map();
const docs = manifest.rows.map(r => {
  const path = realpathSync(resolve(root, r.sourceRef)), rel = relative(root, path);
  if (rel.startsWith('..') || isAbsolute(rel)) throw Error('SOURCE_SCOPE');
  if (!files.has(path)) files.set(path, readFileSync(path));
  const sourceBytes = files.get(path), bytes = sourceBytes.subarray(r.byteStart, r.byteEnd);
  if ('sha256:' + sha(sourceBytes) !== r.sourceRevision || sha(bytes) !== r.contentSha256) throw Error('SOURCE_CHANGED');
  return { candidateId: r.rowId, canonicalId: r.canonicalId, ordinal: r.ordinal, sourceRef: r.sourceRef,
    sourceRevision: r.sourceRevision, workspaceRevision: r.workspaceRevision, byteStart: r.byteStart,
    byteEnd: r.byteEnd, contentSha256: r.contentSha256, sourceBytes, text: bytes.toString('utf8') };
});
const index = buildBm25CorpusReferenceV1(docs);
const queries = [];
for (const r of manifest.rows.filter(r => r.split !== 'TRAIN')) {
  const doc = docs[r.ordinal];
  const query = doc.text.split(/\r?\n/).map(s => s.trim()).find(s => /[\p{L}]{3}/u.test(s) && s.length >= 12 && s.length <= 200);
  if (!query) continue;
  queries.push({ query, target: r.rowId, sourceRef: r.sourceRef, split: r.split, sourceRevision: r.sourceRevision });
  if (queries.length === 500) break;
}
if (queries.length !== 500) throw Error('INSUFFICIENT_HELDOUT_QUERIES');
const rankings = scoreBm25QueriesV1(index, queries.map(q => q.query), { topK: 10 });
let hits = 0, rr = 0, ndcg = 0;
const results = queries.map((q, i) => {
  const ranked = rankings[i].scores;
  const position = ranked.findIndex(s => s.candidateId === q.target);
  if (position >= 0) { hits++; rr += 1 / (position + 1); ndcg += 1 / Math.log2(position + 2); }
  return { querySha256: sha(q.query), target: q.target, sourceRef: q.sourceRef, sourceRevision: q.sourceRevision,
    split: q.split, targetRank: position < 0 ? null : position + 1, top10: ranked.map(s => s.candidateId) };
});
const report = { schema: 'atlas.wave35.bm25-self-retrieval.v1', corpusSha256: sha(raw),
  indexRevision: index.weightingRevision, candidateOrdinalMapChecksum: index.candidateOrdinalMapChecksum,
  queryCount: results.length, recallAt10: hits / results.length, mrrAt10: rr / results.length,
  ndcgAt10: ndcg / results.length, evaluationKind: 'SELF_TEXT_WEAK_LABEL_DIAGNOSTIC',
  independentlyReviewed: false, deployedParadeDb: false, results, canonicalAuthority: false,
  productionAdmission: false, trainingEligible: false };
writeFileSync('.tmp/review/wave35-bm25-self-retrieval-v1.json', JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ queries: results.length, recallAt10: report.recallAt10, mrrAt10: report.mrrAt10, ndcgAt10: report.ndcgAt10 }));
