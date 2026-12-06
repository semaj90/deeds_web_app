import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildTypedGapRecordV1,
  computeGapPriorityV1,
} from './run-gap-aware-feature-intelligence-v1.mts';

test('computeGapPriorityV1 matches exact weighted formula and keeps dispatchAuthorized false', () => {
  const rec = buildTypedGapRecordV1({
    gapId: 'GAP-TEST-01',
    candidateKey: 'image-upload',
    category: 'CANONICAL_IDENTITY',
    blockingCondition: 'Unverified asset binding',
    resolutionOwner: 'evidence-upload-identity.ts',
    recommendedAction: 'Verify SHA-256 readback',
    sourceEvidenceRefs: ['evidence-upload-identity.ts'],
    metrics: {
      intentRelevanceU: 0.95,
      dependencyImportanceD: 0.90,
      evidenceStrengthE: 0.80,
      readinessImprovementR: 0.75,
    },
    availabilityMask: { ast: 1, eg2: 0 },
  });
  // 100 * (0.35*0.95 + 0.25*0.90 + 0.20*0.80 + 0.20*0.75) = 86.75
  assert.equal(rec.priorityScore, 86.75);
  assert.equal(rec.dispatchAuthorized, false);
  assert.equal(computeGapPriorityV1({ intentRelevanceU: 2, dependencyImportanceD: -1, evidenceStrengthE: 0, readinessImprovementR: 0 }), 35);
});
