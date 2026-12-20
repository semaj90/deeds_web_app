import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { summarizeMixedReplayV1 } from './mixed-replay-ui-summary-v1.mjs';

const sha = b => createHash('sha256').update(b).digest('hex');
function fixture() {
  return { schema: 'atlas.mixed-lexical-readonly-replay.v1', identity: { read_only: 'on' },
    querySha256: 'a'.repeat(64), productionAdmission: false, writesPerformed: false,
    workspaceAuthority: { status: 'UNAVAILABLE' }, rankEligibility: { eligible: false }, dagExecution: { ok: true },
    lexicalRankFeatures: { featureNames: ['eg2_768_cos','eg2_512_cos','eg2_256_cos','eg2_128_cos','bm25_csr_norm','byte_ngram_csr_norm',
      'obo_overlap','tree_graphsage_cos','ppr_score','explicit_symbol_hit','user_term_weight_norm','ast_depth_norm','byte_span_log_norm'], rows: [
      { canonicalId: 'a', availability: Array(13).fill(true), values: Array(13).fill(0) },
      { canonicalId: 'b', availability: Array(13).fill(false), values: Array(13).fill(0) }] } };
}
function summarize(r) { const b = Buffer.from(JSON.stringify(r)); return summarizeMixedReplayV1(b, sha(b)); }
test('summary preserves measured zero versus missing and does not promote', () => {
  const result = summarize(fixture());
  assert.equal(result.completeRows, 1);
  assert.ok(result.features.every(f => f.available === 1));
  assert.equal(result.productionAdmission, false);
});
test('rejects substituted, writable and malformed inputs', () => {
  const r = fixture(), b = Buffer.from(JSON.stringify(r));
  assert.throws(() => summarizeMixedReplayV1(b, '0'.repeat(64)), /PIN_MISMATCH/);
  assert.throws(() => summarize({ ...r, writesPerformed: true }), /SCOPE_INVALID/);
  r.lexicalRankFeatures.rows[1].canonicalId = 'a';
  assert.throws(() => summarize(r), /SHAPE_INVALID/);
  r.lexicalRankFeatures.rows[1].canonicalId = 'b';
  r.lexicalRankFeatures.rows[1].availability.pop();
  assert.throws(() => summarize(r), /ROW_INVALID/);
});
