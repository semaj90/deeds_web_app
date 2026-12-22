import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { resolve, relative, isAbsolute } from 'node:path';
import { createHash } from 'node:crypto';
import { buildBm25CorpusReferenceV1, scoreBm25QueriesV1 } from './sparse/lib/bm25-corpus-reference-v1.mjs';
const sha = b => createHash('sha256').update(b).digest('hex');
const read = p => readFileSync('.tmp/review/' + p);
const cohortBytes = read('lineage-query-replay-v10.json'), queryBytes = read('wave35-task-evaluation-proposals-v1.json');
const egBytes = read('wave35-task-eg2-mrl-diagnostic-v2.json');
const cohort = JSON.parse(cohortBytes.toString('utf8').replace(/^\uFEFF/, ''));
const { queries } = JSON.parse(queryBytes), eg = JSON.parse(egBytes);
if (cohort.corpusManifest.length !== 64 || queries.length !== 500 || eg.status !== 'COMPLETE_DIAGNOSTIC' ||
    eg.cohortSha256 !== sha(cohortBytes) || eg.queriesSha256 !== sha(queryBytes) ||
    eg.ordinalChecksum !== cohort.ordinalChecksum || eg.results.length !== queries.length) throw Error('FROZEN_INPUT_MISMATCH');
const root = realpathSync('.'), files = new Map();
const docs = cohort.corpusManifest.map(m => {
  const path = realpathSync(resolve(root, m.sourceRef)), rel = relative(root, path);
  if (rel.startsWith('..') || isAbsolute(rel)) throw Error('SOURCE_SCOPE');
  if (!files.has(path)) files.set(path, readFileSync(path));
  const sourceBytes = files.get(path), bytes = sourceBytes.subarray(m.byteStart, m.byteEnd);
  if ('sha256:' + sha(sourceBytes) !== m.sourceRevision || sha(bytes) !== m.contentSha256) throw Error('SOURCE_CHANGED');
  return { candidateId: m.canonicalId, canonicalId: m.canonicalId, ordinal: m.ordinal,
    sourceRef: m.sourceRef, sourceRevision: m.sourceRevision, workspaceRevision: m.workspaceRevision,
    byteStart: m.byteStart, byteEnd: m.byteEnd, contentSha256: m.contentSha256, sourceBytes, text: bytes.toString('utf8') };
});
const index = buildBm25CorpusReferenceV1(docs);
const rankings = scoreBm25QueriesV1(index, queries.map(q => q.query), { topK: 10 });
const ids = new Map(docs.map(d => [d.candidateId, d]));
let shared = 0, lexicalTotal = 0;
const results = queries.map((q, i) => {
  const dense = eg.results[i];
  if (dense.taskKey !== q.taskKey || dense.querySha256 !== sha(q.query)) throw Error('QUERY_MISMATCH');
  if (dense.observations.length !== docs.length || new Set(dense.observations.map(r => r.candidateId)).size !== docs.length)
    throw Error('DENSE_OBSERVATION_COUNT');
  for (const observation of dense.observations) {
    if (ids.get(observation.candidateId)?.sourceRevision !== observation.sourceRevision ||
        !['eg2_768_cos','eg2_512_cos','eg2_256_cos','eg2_128_cos'].every(k =>
          Number.isFinite(observation.cosines[k]) && Math.abs(observation.cosines[k]) <= 1.000001))
      throw Error('DENSE_OBSERVATION_INVALID');
  }
  const seen = new Set();
  for (const r of dense.ranking) {
    if (!ids.has(r.candidateId) || ids.get(r.candidateId).sourceRevision !== r.sourceRevision ||
        seen.has(r.candidateId) || !Number.isFinite(r.cosine)) throw Error('DENSE_IDENTITY_MISMATCH');
    seen.add(r.candidateId);
  }
  const lexical = rankings[i].scores.filter(r => r.score > 0).map(r => ({
    candidateId: r.candidateId, score: r.score, sourceRevision: r.sourceRevision
  }));
  const overlap = lexical.filter(r => seen.has(r.candidateId)).length;
  shared += overlap; lexicalTotal += lexical.length;
  return { taskKey: q.taskKey, querySha256: sha(q.query), lexical, dense: dense.ranking, overlap };
});
const report = { schema: 'atlas.wave35.task-retrieval-comparison.v1', corpusSha256: sha(cohortBytes),
  queriesSha256: sha(queryBytes), denseReceiptSha256: sha(egBytes), ordinalChecksum: cohort.ordinalChecksum,
  lexicalIndexRevision: index.weightingRevision, lexicalOrdinalChecksum: index.candidateOrdinalMapChecksum,
  queryCount: queries.length, corpusSize: docs.length, lexicalCandidates: lexicalTotal, sharedTop10: shared,
  meanSharedTop10: shared / queries.length, relevanceMetrics: null,
  qualification: 'CPU_QUERY_TRT_DOCUMENT_DIAGNOSTIC', deployedParadeDb: false, independentlyReviewed: false,
  productionAdmission: false, results };
writeFileSync('.tmp/review/wave35-task-retrieval-comparison-v1.json', JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ queries: queries.length, docs: docs.length, lexicalTotal, shared,
  meanSharedTop10: report.meanSharedTop10 }));
