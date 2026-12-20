import {
  comparePairedTournamentRunsV1,
  type CompetitorQueryResult,
  type RetrievalBenchmarkQuery
} from './retrieval-tournament-evaluator-v1.js';

/** A readback from the trusted review/source authority, never a model-generated label. */
export interface QualifiedReviewBindingV1 {
  queryId: string;
  candidateId: string;
  workspaceRevision: string;
  querySourceRevision: string;
  querySourceRef: string;
  candidateSourceRevision: string;
  reviewReceiptChecksum: string;
  reviewerAuthorityReceiptChecksum: string;
  grade: number;
}

export interface PairedReviewQueryV1 {
  queryId: string;
  queryText: string;
  domain: string;
  workspaceRevision: string;
  querySourceRevision: string;
  /** Stable source identity across revisions, supplied by the source authority. */
  querySourceRef: string;
  candidateSourceRevisions: Readonly<Record<string, string>>;
}

const digest = /^sha256:[a-f0-9]{64}$/;

/** The supplied reader must independently authenticate the reviewer and verify source bytes.
 * Missing readback blocks evaluation. A journal declaration alone cannot satisfy this interface.
 */
export async function evaluateQualifiedPairedReviewV1(input: {
  queries: readonly PairedReviewQueryV1[];
  baseline: readonly CompetitorQueryResult[];
  challenger: readonly CompetitorQueryResult[];
  baselineSnapshot: { candidateSnapshotChecksum: string; workspaceRevision: string };
  challengerSnapshot: { candidateSnapshotChecksum: string; workspaceRevision: string };
  readVerifiedReview: (queryId: string, candidateId: string) => Promise<QualifiedReviewBindingV1 | null>;
  iterations?: number;
  seed?: number;
  k?: number;
}) {
  const ids = new Set(input.queries.map(q => q.queryId));
  if (!ids.size || ids.size > 1000 || ids.size !== input.queries.length || [...ids].some(id => !id.trim()))
    throw new Error('REVIEW_QUERY_IDENTITY_INVALID');
  const snapshot = input.baselineSnapshot;
  if (!digest.test(snapshot.candidateSnapshotChecksum) || !digest.test(snapshot.workspaceRevision) ||
      snapshot.candidateSnapshotChecksum !== input.challengerSnapshot.candidateSnapshotChecksum ||
      snapshot.workspaceRevision !== input.challengerSnapshot.workspaceRevision ||
      input.queries.some(q => q.workspaceRevision !== snapshot.workspaceRevision))
    throw new Error('REVIEW_SNAPSHOT_MISMATCH');
  for (const run of [input.baseline, input.challenger]) {
    if (run.length !== ids.size || new Set(run.map(r => r.queryId)).size !== ids.size || run.some(r => !ids.has(r.queryId)))
      throw new Error('REVIEW_RUN_COHORT_MISMATCH');
    for (const r of run) if (r.retrievedCandidateIds.length > 1000 || r.retrievedCandidateIds.some(id => !id.trim()) ||
      r.scores.length !== r.retrievedCandidateIds.length ||
      r.scores.some(s => !Number.isFinite(s)) || new Set(r.retrievedCandidateIds).size !== r.retrievedCandidateIds.length)
      throw new Error('REVIEW_RUN_CANDIDATES_INVALID');
  }
  const queries: RetrievalBenchmarkQuery[] = [];
  const receipts: string[] = [];
  const baseline = new Map(input.baseline.map(r => [r.queryId, r]));
  const challenger = new Map(input.challenger.map(r => [r.queryId, r]));
  for (const q of input.queries) {
    if (!digest.test(q.workspaceRevision) || !digest.test(q.querySourceRevision) ||
        typeof q.querySourceRef !== 'string' || !q.querySourceRef.trim()) throw new Error('REVIEW_QUERY_REVISION_INVALID');
    const candidates = new Set([...Object.keys(q.candidateSourceRevisions),
      ...baseline.get(q.queryId)!.retrievedCandidateIds,
      ...challenger.get(q.queryId)!.retrievedCandidateIds]);
    if (candidates.size > 1000) throw new Error('REVIEW_CANDIDATE_LIMIT_EXCEEDED');
    const grades: Record<string, number> = Object.create(null);
    for (const candidateId of candidates) {
      const revision = Object.hasOwn(q.candidateSourceRevisions, candidateId) ? q.candidateSourceRevisions[candidateId] : undefined;
      if (!revision || !digest.test(revision)) throw new Error('REVIEW_CANDIDATE_REVISION_MISSING');
      const review = await input.readVerifiedReview(q.queryId, candidateId);
      if (!review || review.queryId !== q.queryId || review.candidateId !== candidateId ||
          review.workspaceRevision !== q.workspaceRevision || review.querySourceRevision !== q.querySourceRevision ||
          review.querySourceRef !== q.querySourceRef ||
          review.candidateSourceRevision !== revision || !digest.test(review.reviewReceiptChecksum) ||
          !digest.test(review.reviewerAuthorityReceiptChecksum) || !Number.isInteger(review.grade) || review.grade < 0 || review.grade > 3)
        throw new Error('REVIEW_AUTHORITY_OR_SOURCE_UNVERIFIED');
      grades[candidateId] = review.grade;
      receipts.push(review.reviewReceiptChecksum, review.reviewerAuthorityReceiptChecksum);
    }
    const relevant = Object.keys(grades).filter(id => grades[id] > 0);
    if (!relevant.length) throw new Error('REVIEW_ANSWERABILITY_UNVERIFIED');
    queries.push({ queryId: q.queryId, queryText: q.queryText, domain: q.domain,
      groundTruthCandidateIds: relevant, relevanceGrades: grades });
  }
  return { comparison: comparePairedTournamentRunsV1({ queries, baseline: input.baseline,
    challenger: input.challenger, iterations: input.iterations, seed: input.seed, k: input.k,
    sourceGroupByQuery: Object.fromEntries(input.queries.map(q => [q.queryId, q.querySourceRef])) }),
    reviewReceiptChecksums: [...new Set(receipts)].sort(), promotionEligible: false as const };
}
