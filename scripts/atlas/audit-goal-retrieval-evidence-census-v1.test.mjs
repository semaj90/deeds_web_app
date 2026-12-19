import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizeGoalEvidenceV1 } from './audit-goal-retrieval-evidence-census-v1.mjs';
import { hashGoldenReviewCohortV1 } from './lib/golden-review-journal-v1.mjs';

const reviewBytes = Buffer.from(JSON.stringify({ queryPacketKey: 'q1', judgments: [{ packetKey: 'p1' }] }) + '\n');

test('census distinguishes logged queries from bound evidence without promoting', () => {
  const report = summarizeGoalEvidenceV1({ reviewBytes, logs: [
    { queryHash: 'a', representationId: null, modelRevision: null },
    { queryHash: 'a', representationId: 'r', modelRevision: 'm' },
  ] });
  assert.equal(report.distinctLoggedQueryHashes, 1);
  assert.equal(report.representationBoundLogRows, 1);
  assert.equal(report.proposedReviewPairs, 1);
  assert.equal(report.reviewCohortChecksum, hashGoldenReviewCohortV1(reviewBytes));
  assert.equal(report.independentlyAuthenticatedReviews, null);
  assert.equal(report.promotionEligible, false);
  assert.equal(report.writesPerformed, false);
});

test('rejects a journal from another cohort', () => {
  assert.throws(() => summarizeGoalEvidenceV1({ reviewBytes, logs: [], journal: '{"cohortChecksum":"wrong"}\n' }));
});
