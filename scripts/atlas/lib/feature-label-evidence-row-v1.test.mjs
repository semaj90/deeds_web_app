import test from 'node:test';
import assert from 'node:assert/strict';
import { FeatureLabelEvidenceRowV1Schema as S, FL_EVIDENCE_FEATURES_V1 as F, FL_EVIDENCE_ABI_V1, signalMaskV1 } from './feature-label-evidence-row-v1.mjs';

const base = () => ({
  abi: FL_EVIDENCE_ABI_V1, packet_key: 'packet:abc', source_ref: 'src/a.ts',
  source_revision: 'sha256:' + 'a'.repeat(64), feature_revision: 'fr1',
  candidate_label: 'auth-session', candidate_method: 'BM25_PHRASE',
  features: Object.fromEntries(F.map((n) => [n, null])),
  null_reasons: Object.fromEntries(F.map((n) => [n, 'NOT_COMPUTED'])),
});
const measured = (r, n, v) => { r.features[n] = v; delete r.null_reasons[n]; return r; };

test('all-null row is valid and mask is 0', () => {
  const r = S.parse(base());
  assert.equal(signalMaskV1(r.features), 0);
});
test('zero is a measured value, not missing', () => {
  const r = S.parse(measured(base(), 'bm25_phrase', 0));
  assert.equal(signalMaskV1(r.features), 1 << F.indexOf('bm25_phrase'));
});
test('null without reason is rejected', () => {
  const r = base(); delete r.null_reasons.bm25_phrase;
  assert.equal(S.safeParse(r).success, false);
});
test('measured with reason is rejected', () => {
  const r = base(); r.features.bm25_phrase = 0.5;
  assert.equal(S.safeParse(r).success, false);
});
test('out of range, bad revision and extra key are rejected', () => {
  assert.equal(S.safeParse(measured(base(), 'bm25_phrase', 1.2)).success, false);
  assert.equal(S.safeParse({ ...base(), source_revision: 'sha256:abc' }).success, false);
  assert.equal(S.safeParse({ ...base(), extra: 1 }).success, false);
});
test('ABI has 16 features', () => assert.equal(F.length, 16));
