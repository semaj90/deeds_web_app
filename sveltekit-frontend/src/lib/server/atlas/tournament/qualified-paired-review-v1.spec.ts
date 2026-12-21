import { describe, expect, it } from 'vitest';
import { evaluateQualifiedPairedReviewV1, type QualifiedReviewBindingV1 } from './qualified-paired-review-v1.js';

const hash = (c: string) => `sha256:${c.repeat(64)}`;
const query = { queryId: 'q', queryText: 'symbol', domain: 'compiler', workspaceRevision: hash('a'),
  querySourceRevision: hash('b'), querySourceRef: 'source:compiler', candidateSourceRevisions: { x: hash('c'), y: hash('d') } };
const run = (ids: string[]) => [{ queryId: 'q', retrievedCandidateIds: ids, scores: ids.map(() => 1), latencyMs: 1, memoryBytesEstimate: 0 }];
const readVerifiedReview = async (_q: string, id: string): Promise<QualifiedReviewBindingV1> => ({
  queryId: 'q', candidateId: id, workspaceRevision: hash('a'), querySourceRevision: hash('b'), querySourceRef: 'source:compiler',
  candidateSourceRevision: id === 'x' ? hash('c') : hash('d'), reviewReceiptChecksum: hash('e'),
  reviewerAuthorityReceiptChecksum: hash('f'), grade: id === 'x' ? 3 : 0
});
const snapshot = { candidateSnapshotChecksum: hash('1'), workspaceRevision: hash('a') };
const input = () => ({ queries: [query], baseline: run(['y', 'x']), challenger: run(['x', 'y']),
  baselineSnapshot: snapshot, challengerSnapshot: snapshot, readVerifiedReview, iterations: 100 });

describe('qualified paired review', () => {
  it('uses existing paired metrics for fully bound reviews', async () => {
    const result = await evaluateQualifiedPairedReviewV1(input());
    expect(result.comparison.aggregate.meanDelta).toBeGreaterThan(0);
    expect(result.comparison).toMatchObject({ resamplingUnit: 'SOURCE_GROUP', aggregate: { sourceGroupCount: 1 } });
    expect(result.promotionEligible).toBe(false);
  });
  it('groups revisions of one source together and separates different source identities', async () => {
    const base = input();
    const queries = [query, { ...query, queryId: 'q2', querySourceRevision: hash('7') },
      { ...query, queryId: 'q3', querySourceRef: 'source:other' }];
    const expand = (rows: ReturnType<typeof run>) => queries.map(q => ({ ...rows[0], queryId: q.queryId }));
    const result = await evaluateQualifiedPairedReviewV1({ ...base, queries,
      baseline: expand(base.baseline), challenger: expand(base.challenger),
      readVerifiedReview: async (queryId, id) => {
        const q = queries.find(row => row.queryId === queryId)!;
        return { ...await readVerifiedReview(queryId, id), queryId, querySourceRef: q.querySourceRef,
          querySourceRevision: q.querySourceRevision };
      } });
    expect(result.comparison).toMatchObject({ resamplingUnit: 'SOURCE_GROUP',
      aggregate: { queryCount: 3, sourceGroupCount: 2 } });
  });
  it('rejects missing or stale authority readback', async () => {
    await expect(evaluateQualifiedPairedReviewV1({ ...input(), readVerifiedReview: async () => null }))
      .rejects.toThrow('REVIEW_AUTHORITY_OR_SOURCE_UNVERIFIED');
    await expect(evaluateQualifiedPairedReviewV1({ ...input(), readVerifiedReview: async (q, id) => ({
      ...await readVerifiedReview(q, id), candidateSourceRevision: hash('0') }) }))
      .rejects.toThrow('REVIEW_AUTHORITY_OR_SOURCE_UNVERIFIED');
    await expect(evaluateQualifiedPairedReviewV1({ ...input(), readVerifiedReview: async (q, id) => ({
      ...await readVerifiedReview(q, id), querySourceRef: 'source:other' }) }))
      .rejects.toThrow('REVIEW_AUTHORITY_OR_SOURCE_UNVERIFIED');
  });
  it('rejects unbound candidates and malformed score alignment', async () => {
    await expect(evaluateQualifiedPairedReviewV1({ ...input(), challengerSnapshot: { ...snapshot, candidateSnapshotChecksum: hash('2') } }))
      .rejects.toThrow('REVIEW_SNAPSHOT_MISMATCH');
    await expect(evaluateQualifiedPairedReviewV1({ ...input(), challenger: run(['z']) }))
      .rejects.toThrow('REVIEW_CANDIDATE_REVISION_MISSING');
    await expect(evaluateQualifiedPairedReviewV1({ ...input(), challenger: [{ ...run(['x'])[0], scores: [] }] }))
      .rejects.toThrow('REVIEW_RUN_CANDIDATES_INVALID');
  });
});
