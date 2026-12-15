import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildEg2MrlNoWritePlanV1,
  E10_TARGET_COLLECTION,
  validateEg2MrlContractV1,
} from './plan-eg2-mrl-qdrant-projection-v1.mjs';

test('RP-02 rejects eg2_512 and enforces eg2_256, eg2_768, bm25_code', () => {
  assert.throws(
    () =>
      validateEg2MrlContractV1({
        collection: E10_TARGET_COLLECTION,
        vectors: ['eg2_256', 'eg2_512', 'eg2_768'],
        sparseVectors: ['bm25_code'],
      }),
    /RP02_UNSUPPORTED_VECTOR_EG2_512/,
  );

  const ok = validateEg2MrlContractV1({
    collection: E10_TARGET_COLLECTION,
    vectors: ['eg2_768', 'eg2_256'],
    sparseVectors: ['bm25_code'],
  });
  assert.deepEqual(ok.vectors, ['eg2_256', 'eg2_768']);
  assert.deepEqual(ok.sparseVectors, ['bm25_code']);
});

test('E10 planner stays read-only and blocks when source qualification or collection is missing', () => {
  const plan = buildEg2MrlNoWritePlanV1({
    pgRepresentations: [
      { representation_id: 'semantic_768_eg2_trt_rtx_v1', row_count: 15304, source_id_present_count: 0 },
    ],
    qdrantCollectionExists: false,
    qdrantPointCount: 0,
  });

  assert.equal(plan.writesPerformed, false);
  assert.equal(plan.canonicalAuthority, false);
  assert.equal(plan.readyForAuthorizedApply, false);
  assert.ok(plan.blockers.includes('NO_SOURCE_ID_EG2_ROWS'));
  assert.ok(plan.blockers.includes('QDRANT_COLLECTION_NOT_CREATED'));
  assert.match(plan.planSha256, /^sha256:[a-f0-9]{64}$/);
});

test('source IDs and a populated FP32 column do not prove exact projection eligibility', () => {
  const plan = buildEg2MrlNoWritePlanV1({
    pgRepresentations: [{ representation_id: 'semantic_768_eg2_trt_rtx_v1', row_count: 135287,
      source_id_present_count: 135287, qualified_source_count: 135287, fp32_present_count: 4 }],
    qdrantCollectionExists: true,
    qdrantPointCount: 135287,
  });
  assert.equal(plan.readyForAuthorizedApply, false);
  assert.equal(plan.writesPerformed, false);
  assert.ok(plan.blockers.includes('EXACT_PROJECTION_ELIGIBILITY_NOT_VERIFIED'));
});
