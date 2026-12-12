import { describe, expect, it } from 'vitest';
import { exportPolicyFeatureRow } from './turbovec-policy-bridge.js';

describe('legacy TurboVec policy feature export', () => {
  it('refuses synthetic feature values and assumed relevance labels', () => {
    expect(exportPolicyFeatureRow({
      packetId: 'candidate:fixture',
      cosineScore: 0.91,
      concepts: ['retrieval'],
    })).toEqual({
      schema: 'atlas.policy-feature-row-export.v1',
      status: 'BLOCKED',
      reason: 'LEGACY_FEATURES_UNQUALIFIED_AND_ABI_MISMATCHED',
      trainingEligible: false,
      featureRow: null,
    });
  });
});
