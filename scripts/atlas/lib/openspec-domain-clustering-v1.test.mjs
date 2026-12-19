import test from 'node:test';
import assert from 'node:assert/strict';
import { argmaxFiniteV1, clusterDomainSignaturesV1 } from './openspec-domain-clustering-v1.mjs';

test('active basis covers nine domains and scatters zero rows', () => {
  const basis = Array.from({ length: 9 }, (_, i) => Array.from({ length: 9 }, (_, j) => +(i === j)));
  const result = clusterDomainSignaturesV1([Array(9).fill(0), ...basis, [1, 1, 0, 0, 0, 0, 0, 0, 0]]);
  assert.deepEqual(result.activeOrdinals, [1,2,3,4,5,6,7,8,9,10]);
  for (const lane of [result.kmeans, result.emeans]) {
    assert.equal(lane.labels[0], 0);
    assert.ok(lane.labels.slice(1).every(x => x >= 1 && x <= 9));
    assert.ok(lane.centers.flat().every(Number.isFinite));
    assert.deepEqual(lane.scoreShape, [10, 9]);
  }
  assert.deepEqual(result.kmeans.labels.slice(1, 10), [1,2,3,4,5,6,7,8,9]);
  assert.deepEqual(clusterDomainSignaturesV1(basis), clusterDomainSignaturesV1(basis));
});

test('rejects malformed signatures and score vectors', () => {
  assert.throws(() => clusterDomainSignaturesV1([[0]]), /INVALID_DOMAIN_SIGNATURE/);
  assert.throws(() => clusterDomainSignaturesV1([Array(9).fill(2)]), /INVALID_DOMAIN_SIGNATURE/);
  assert.throws(() => argmaxFiniteV1([], 9), /SCORE_WIDTH_MISMATCH/);
  assert.throws(() => argmaxFiniteV1([NaN], 1), /NONFINITE/);
  assert.throws(() => argmaxFiniteV1([Infinity], 1), /NONFINITE/);
  assert.equal(argmaxFiniteV1([-2, -1, -1], 3), 1);
  const empty = clusterDomainSignaturesV1([Array(9).fill(0)]);
  assert.deepEqual(empty.emeans.labels, [0]);
  assert.deepEqual(empty.emeans.membershipCounts, Array(9).fill(0));
});
