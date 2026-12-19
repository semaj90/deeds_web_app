import test from 'node:test';
import assert from 'node:assert/strict';
import { assessReadonlyRankCoverageV1, bindQualifiedRankProjectionV1 } from './qualified-rank-projection-binding-v1.mjs';

const names = ['eg2_768_cos','eg2_512_cos','eg2_256_cos','eg2_128_cos','bm25_csr_norm',
  'byte_ngram_csr_norm','obo_overlap','tree_graphsage_cos','ppr_score','explicit_symbol_hit',
  'user_term_weight_norm','ast_depth_norm','byte_span_log_norm'];
const rows = ['a','b'].map(canonicalId => ({ canonicalId, sourceRevision: 's', workspaceRevision: 'w' }));
const keys = new Set(['PACKET_CANDIDATE:a','PACKET_CANDIDATE:b']);
function projection() {
  return { featureNames: [...names], featureSchemaRevision: 'atlas-rank-features-v1',
    featureSchemaSha256: '9e8694089dfbfe2b0b7dea2ce07003148f35f24b7a679e85141362e10d2326a3',
    identities: [...rows].reverse(), values: [Array(13).fill(2), Array(13).fill(1)],
    availability: [Array(13).fill(true), Array(13).fill(true)] };
}
test('binds by identity even when projection order changes', () => {
  assert.deepEqual(bindQualifiedRankProjectionV1(rows, projection(), keys).map(r => r.values[0]), [1,2]);
});
test('rejects changed schema, stale or duplicate identity, invalid values and masks', () => {
  for (const mutate of [
    p => p.featureNames.reverse(),
    p => p.identities[0] = { ...p.identities[0], sourceRevision: 'stale' },
    p => p.identities[0] = p.identities[1],
    p => p.values[0][0] = NaN,
    p => p.availability[0][0] = false,
    p => p.availability[0][0] = 1,
  ]) {
    const p = projection(); mutate(p);
    assert.throws(() => bindQualifiedRankProjectionV1(rows, p, keys));
  }
  assert.throws(() => bindQualifiedRankProjectionV1(rows, projection(), new Set()));
});
test('coverage cannot grant a learned checkpoint admission', () => {
  assert.equal(assessReadonlyRankCoverageV1([{ availability: Array(13).fill(true) }]).eligible, false);
  const partial = assessReadonlyRankCoverageV1([{ availability: Array.from({ length: 13 }, (_, i) => i < 4) }]);
  assert.equal(partial.featureCoverage, 4 / 13);
  assert.equal(partial.reason, 'FEATURE_COVERAGE_BELOW_GATE');
  assert.throws(() => assessReadonlyRankCoverageV1([]));
});
