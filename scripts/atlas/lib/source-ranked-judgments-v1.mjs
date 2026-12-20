import { createHash } from 'node:crypto';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');

// Judgments are supplied independently of the retrieval scores. Source-level
// metrics collapse chunks by their first ranked occurrence.
export function validateSourceJudgmentsV1(bytes, expectedSha256, sources) {
  if (sha(bytes) !== expectedSha256) throw new Error('JUDGMENT_DIGEST_MISMATCH');
  const data = JSON.parse(bytes);
  if (data.schema !== 'atlas.source-ranked-judgments.v1' || !Array.isArray(data.queries) || !data.queries.length)
    throw new Error('JUDGMENT_SCHEMA_INVALID');
  const ids = new Set();
  for (const q of data.queries) {
    if (!q || typeof q.id !== 'string' || !q.id || ids.has(q.id) || typeof q.query !== 'string' || !q.query.trim() ||
        typeof q.reviewerRef !== 'string' || !q.reviewerRef || typeof q.rubricRef !== 'string' || !q.rubricRef ||
        !Array.isArray(q.judgments) || !q.judgments.length) throw new Error('JUDGMENT_QUERY_INVALID');
    ids.add(q.id);
    const refs = new Set();
    let relevant = false;
    for (const j of q.judgments) {
      if (!j || refs.has(j.sourceRef) || !sources.has(j.sourceRef) ||
          sources.get(j.sourceRef).file.sourceRevision !== j.sourceRevision ||
          !Number.isInteger(j.grade) || j.grade < 0 || j.grade > 4) throw new Error('JUDGMENT_SOURCE_INVALID');
      refs.add(j.sourceRef);
      relevant ||= j.grade > 0;
    }
    if (!relevant) throw new Error('JUDGMENT_NO_RELEVANT_SOURCE');
  }
  return data.queries;
}

export function scoreSourceRankingV1(rankedSources, judgments, k = 10) {
  if (!Number.isSafeInteger(k) || k < 1) throw new Error('INVALID_RANK_CUTOFF');
  const grades = new Map(judgments.map(j => [j.sourceRef, j.grade]));
  const ranked = [...new Set(rankedSources)];
  const top = ranked.slice(0, k);
  const relevant = [...grades.values()].filter(g => g > 0).length;
  if (!relevant) throw new Error('JUDGMENT_NO_RELEVANT_SOURCE');
  const dcg = values => values.reduce((sum, g, i) => sum + (2 ** g - 1) / Math.log2(i + 2), 0);
  const ideal = dcg([...grades.values()].sort((a, b) => b - a).slice(0, k));
  const first = ranked.findIndex(s => (grades.get(s) ?? 0) > 0);
  return { recallAtK: top.filter(s => (grades.get(s) ?? 0) > 0).length / relevant,
    reciprocalRank: first < 0 || first >= k ? 0 : 1 / (first + 1),
    ndcgAtK: dcg(top.map(s => grades.get(s) ?? 0)) / ideal,
    unjudgedAtK: top.filter(s => !grades.has(s)).length };
}
