import test from 'node:test';
import assert from 'node:assert/strict';
import {
  build16DRoutingVectorV1,
  classifyAdaptiveIntentV1,
  computeAdaptiveLaneWeightsV1,
  detectExplicitIdentifiersV1,
  normalizeWeightsForUsableScoresV1,
  scoreCandidateMaskedV1,
  scoreEpisodicMemoryV1,
  updateOfflineLaneWeightsV1,
} from './adaptive-intent-retrieval-controller-v1.mts';

test('scoreCandidateMaskedV1 preserves missing scores via m_i=0 and abstains when denominator is zero', () => {
  const weights = computeAdaptiveLaneWeightsV1({ intentClass: 'VERIFICATION_FIX_ERRORS' });
  const partial = scoreCandidateMaskedV1(weights, {
    lexical_bm25: 0.8,
    eg2_semantic: null,
    ast_cst_lsp: 0.9,
    okf_docs: null,
    graph_ppr: null,
    engram_history: null,
  });
  assert.equal(partial.abstained, false);
  assert.equal(partial.availabilityMask.eg2_semantic, 0);
  assert.equal(partial.availabilityMask.ast_cst_lsp, 1);
  assert.ok(partial.score !== null && partial.score > 0.8);

  const empty = scoreCandidateMaskedV1(weights, {});
  assert.equal(empty.abstained, true);
  assert.equal(empty.score, null);
  assert.equal(empty.availableWeightSum, 0);
});

test('observed lane weights normalize only queried lanes and return null when none has a usable score', () => {
  const base = computeAdaptiveLaneWeightsV1({ intentClass: 'VERIFICATION_FIX_ERRORS' });
  const oneLane = normalizeWeightsForUsableScoresV1(base, {
    lexical_bm25: 0,
    eg2_semantic: null,
    ast_cst_lsp: Number.NaN,
  });
  assert.ok(oneLane);
  assert.equal(oneLane.lexical_bm25, 1);
  assert.equal(oneLane.eg2_semantic, 0);
  assert.equal(oneLane.ast_cst_lsp, 0);

  assert.equal(normalizeWeightsForUsableScoresV1(base, {
    lexical_bm25: null,
    eg2_semantic: undefined,
    ast_cst_lsp: Number.POSITIVE_INFINITY,
  }), null);
});

test('adaptive controller classifies intent, decays episodic memory, builds 16D vector, and updates offline weights', () => {
  const intent = classifyAdaptiveIntentV1('Verify missing OpenSpec task identities and audit AST spans');
  assert.equal(intent.intentClass, 'VERIFICATION_FIX_ERRORS');

  const ep = {
    episodeType: 'IDENTITY_CLASSIFICATION_CORRECTION',
    domain: 'agent',
    relatedDomains: ['symbol'],
    observation: { note: 'missing openspec task identities' },
    recommendedBehavior: ['Verify exact source bytes'],
    confirmationReliability: 1,
    ageDays: 10,
    canonicalAuthority: false,
  };
  const hFresh = scoreEpisodicMemoryV1(intent.extractedConcepts, { ...ep, ageDays: 0 });
  const hOld = scoreEpisodicMemoryV1(intent.extractedConcepts, ep);
  assert.ok(hFresh > hOld && hOld > 0);

  const x16 = build16DRoutingVectorV1({
    exactTaskIdentityPresent: false,
    requestsResearch: false,
    requestsImplementation: false,
    requestsVerification: true,
    referencesPreviousWork: true,
    explicitCodeSymbolPresent: false,
    apiDocsRefPresent: false,
    graphTerminologyPresent: false,
    relevantMemoryAvailable: true,
    reviewedPreferenceAvailable: true,
    priorRecommendationRejected: false,
    currentSourceIdentityQualified: true,
    compatibleEg2Available: false,
    structuralEvidenceAvailable: true,
    applicableGraphEvidenceAvailable: false,
    remainingRetrievalBudgetNorm: 0.9,
  });
  assert.equal(x16.length, 16);

  const base = computeAdaptiveLaneWeightsV1({ intentClass: 'CODE_IMPLEMENTATION' });
  const blocked = updateOfflineLaneWeightsV1(base, null);
  assert.equal(blocked.status, 'BLOCKED_NO_VERIFIED_RECEIPT');
  assert.deepEqual(blocked.weights, base);

  const updated = updateOfflineLaneWeightsV1(base, {
    schema: 'atlas.adaptive-lane-feedback-receipt.v1',
    receiptId: 'verified-outcome-1',
    receiptSha256: 'a'.repeat(64),
    verifiedBy: 'independent-verifier-v1',
    verificationStatus: 'VERIFIED_PASS',
    laneRewards: { ast_cst_lsp: 0.8, okf_docs: -0.2 },
  }, 0.2);
  assert.equal(updated.status, 'UPDATED_FROM_VERIFIED_RECEIPT');
  assert.ok(updated.weights.ast_cst_lsp > base.ast_cst_lsp);
  assert.ok(updated.weights.okf_docs < base.okf_docs);

  const malformed = updateOfflineLaneWeightsV1(base, {
    schema: 'atlas.adaptive-lane-feedback-receipt.v1',
    receiptId: 'verified-outcome-2',
    receiptSha256: 'invalid',
    verifiedBy: 'independent-verifier-v1',
    verificationStatus: 'VERIFIED_FAIL',
    laneRewards: { ast_cst_lsp: Number.NaN },
  }, 0.2);
  assert.equal(malformed.status, 'BLOCKED_INVALID_VERIFIED_RECEIPT');
  assert.deepEqual(malformed.weights, base);
});

test('detectExplicitIdentifiersV1 and explicitIdentifierBoost prioritize lexical_bm25 and ast_cst_lsp', () => {
  const prompt = 'Fix UPSTREAM_CHUNK_ID_INVALID in hnsw.iterative_scan with batchCosineTopK --dry-run';
  const signals = detectExplicitIdentifiersV1(prompt);
  assert.equal(signals.hasExplicitIdentifier, true);
  assert.deepEqual(signals.errorCodes, ['UPSTREAM_CHUNK_ID_INVALID']);
  assert.ok(signals.dottedIdentifiers.includes('hnsw.iterative_scan'));
  assert.ok(signals.symbolIdentifiers.includes('batchCosineTopK'));
  assert.ok(signals.cliFlags.includes('--dry-run'));

  const classified = classifyAdaptiveIntentV1(prompt);
  assert.equal(classified.intentClass, 'VERIFICATION_FIX_ERRORS');
  assert.equal(classified.explicitIdentifiers.hasExplicitIdentifier, true);

  const plainWeights = computeAdaptiveLaneWeightsV1({
    intentClass: classified.intentClass,
    explicitIdentifierBoost: false,
  });
  const boostedWeights = computeAdaptiveLaneWeightsV1({
    intentClass: classified.intentClass,
    explicitIdentifierBoost: true,
  });
  assert.ok(boostedWeights.lexical_bm25 > plainWeights.lexical_bm25);
  const sum = Object.values(boostedWeights).reduce((acc, v) => acc + v, 0);
  assert.ok(Math.abs(sum - 1) < 1e-4);

  const proseOnly = detectExplicitIdentifiersV1('Explain how retrieval ranking works in general');
  assert.equal(proseOnly.hasExplicitIdentifier, false);
});
