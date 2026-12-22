import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
const sha = b => createHash('sha256').update(b).digest('hex');
const read = p => readFileSync('.tmp/review/' + p);
const corpusBytes = read('wave35-structural-corpus-v1.json');
const queryBytes = read('wave35-task-evaluation-proposals-v1.json');
const reportBytes = read('wave35-task-bm25-diagnostic-v1.json');
const corpus = JSON.parse(corpusBytes), queries = JSON.parse(queryBytes).queries, report = JSON.parse(reportBytes);
if (report.corpusSha256 !== sha(corpusBytes) || report.queriesSha256 !== sha(queryBytes)
    || report.results.length !== queries.length) throw Error('INPUT_IDENTITY_MISMATCH');
const rows = new Map(corpus.rows.map(r => [r.rowId, r]));
if (rows.size !== corpus.rows.length) throw Error('DUPLICATE_CORPUS_ID');
let candidates = 0;
for (const [i, result] of report.results.entries()) {
  const query = queries[i];
  if (result.taskKey !== query.taskKey || result.taskRevision !== query.taskRevision
      || result.querySha256 !== sha(query.query) || result.candidates.length > 10) throw Error('QUERY_MISMATCH');
  const seen = new Set();
  let previous = Infinity;
  for (const candidate of result.candidates) {
    const row = rows.get(candidate.candidateId);
    if (!row || seen.has(candidate.candidateId) || row.ordinal !== candidate.ordinal ||
        row.sourceRef !== candidate.sourceRef || row.sourceRevision !== candidate.sourceRevision ||
        !Number.isFinite(candidate.score) || candidate.score > previous) throw Error('CANDIDATE_MISMATCH');
    seen.add(candidate.candidateId); previous = candidate.score; candidates++;
  }
}
const receipt = { schema: 'atlas.wave35.task-bm25-readback.v1', reportSha256: sha(reportBytes),
  queries: queries.length, candidates, identityAndOrderVerified: true,
  scoreRecomputationVerified: false, independentlyReviewedRelevance: false, productionAdmission: false };
writeFileSync('.tmp/review/wave35-task-bm25-readback-v1.json', JSON.stringify(receipt, null, 2) + '\n');
console.log(JSON.stringify(receipt));
