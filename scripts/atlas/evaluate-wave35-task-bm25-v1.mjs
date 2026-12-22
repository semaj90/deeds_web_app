import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { resolve, relative, isAbsolute } from 'node:path';
import { createHash } from 'node:crypto';
import { buildBm25CorpusReferenceV1, scoreBm25QueriesV1 } from './sparse/lib/bm25-corpus-reference-v1.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const corpusBytes = readFileSync('.tmp/review/wave35-structural-corpus-v1.json');
const queryBytes = readFileSync('.tmp/review/wave35-task-evaluation-proposals-v1.json');
const corpus = JSON.parse(corpusBytes), { queries } = JSON.parse(queryBytes);
if (corpus.rows.length !== 2048 || sha(JSON.stringify(corpus.rows)) !== corpus.rowsSha256 ||
    queries.length !== 500 || new Set(queries.map(q => q.taskKey)).size !== 500) throw Error('FROZEN_INPUT_INVALID');
const root = realpathSync('.'), files = new Map();
const docs = corpus.rows.map(r => {
  const path = realpathSync(resolve(root, r.sourceRef)), rel = relative(root, path);
  if (rel.startsWith('..') || isAbsolute(rel)) throw Error('SOURCE_SCOPE');
  if (!files.has(path)) files.set(path, readFileSync(path));
  const sourceBytes = files.get(path), bytes = sourceBytes.subarray(r.byteStart, r.byteEnd);
  if ('sha256:' + sha(sourceBytes) !== r.sourceRevision || sha(bytes) !== r.contentSha256) throw Error('SOURCE_CHANGED');
  return { candidateId: r.rowId, canonicalId: r.canonicalId, ordinal: r.ordinal, sourceRef: r.sourceRef,
    sourceRevision: r.sourceRevision, workspaceRevision: r.workspaceRevision, byteStart: r.byteStart,
    byteEnd: r.byteEnd, contentSha256: r.contentSha256, sourceBytes, text: bytes.toString('utf8') };
});
for (const q of queries) {
  const path = realpathSync(resolve(root, q.source)), rel = relative(root, path);
  if (rel.startsWith('..') || isAbsolute(rel) || sha(readFileSync(path)) !== q.sourceSha256 ||
      sha(q.query) !== q.querySha256) throw Error('QUERY_SOURCE_CHANGED:' + q.taskKey);
}
const index = buildBm25CorpusReferenceV1(docs);
const rankings = scoreBm25QueriesV1(index, queries.map(q => q.query), { topK: 10 });
const results = queries.map((q, i) => ({
  taskKey: q.taskKey, taskRevision: q.taskRevision, querySha256: q.querySha256,
  relevanceLabel: null, candidates: rankings[i].scores.map(s => ({
    candidateId: s.candidateId, ordinal: s.ordinal, score: s.score,
    sourceRef: s.sourceRef, sourceRevision: s.sourceRevision
  }))
}));
const report = { schema: 'atlas.wave35.task-bm25-diagnostic.v1', corpusSha256: sha(corpusBytes),
  queriesSha256: sha(queryBytes), indexRevision: index.weightingRevision,
  candidateOrdinalMapChecksum: index.candidateOrdinalMapChecksum,
  queryCount: results.length, queriesWithCandidates: results.filter(r => r.candidates.length).length,
  independentlyReviewed: false, relevanceMetrics: null, deployedParadeDb: false, results,
  canonicalAuthority: false, productionAdmission: false, trainingEligible: false };
writeFileSync('.tmp/review/wave35-task-bm25-diagnostic-v1.json', JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ queries: results.length, withCandidates: report.queriesWithCandidates,
  candidates: results.reduce((n, r) => n + r.candidates.length, 0), reviewed: 0 }));
