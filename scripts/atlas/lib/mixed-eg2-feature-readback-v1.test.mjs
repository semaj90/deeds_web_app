import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { verifyMixedEg2FeatureReadbackV1 } from './mixed-eg2-feature-readback-v1.mjs';
const sha = b => createHash('sha256').update(b).digest('hex');
function fixture() {
  const bytes = Buffer.from('const café = 1;'), sourceRevision = 'sha256:' + sha(bytes), query = 'café';
  const names = [768,512,256,128].map(d => `eg2_${d}_cos`), cosines = Object.fromEntries(names.map(n => [n, 0.731234567]));
  const identity = { canonicalId: 'c', sourceRevision, workspaceRevision: 'w' };
  const report = { querySha256: sha(query), codeEg2Receipt: { qualification: 'DIAGNOSTIC_ONLY', canonicalAuthority: false,
    writesPerformed: false, querySha256: sha(query), rows: [{ ...identity, contentSha256: sha(bytes),
      inputSha256: sha(`title: a.ts | text: ${bytes}`), cosines }] },
    verifiedCodeSpans: [{ canonicalChunkId: 'c', sourceRevision, sourceRef: 'a.ts', byteStart: 0, byteEnd: bytes.length, sourceSpanDigest: sourceRevision }],
    code: { refs: [{ canonicalChunkId: 'c', sourceRevision, workspaceRevision: 'w', sourceRef: 'a.ts' }] },
    lexicalRankFeatures: { featureNames: names, rows: [{ ...identity, availability: names.map(() => true), values: names.map(() => Math.fround(0.731234567)) }] } };
  return { bytes, query, report };
}
test('verifies FP32 feature binding against source and input bytes', () => {
  const { bytes, query, report } = fixture();
  assert.deepEqual(verifyMixedEg2FeatureReadbackV1(report, query, () => bytes).verified, ['c']);
});
test('rejects substituted source, query, scores and candidate identity', () => {
  for (const change of [r => { r.codeEg2Receipt.rows[0].inputSha256 = 'bad'; },
    r => { r.lexicalRankFeatures.rows[0].values[0] = 0; },
    r => { r.lexicalRankFeatures.rows[0].workspaceRevision = 'other'; }]) {
    const { bytes, query, report } = fixture(); change(report);
    assert.throws(() => verifyMixedEg2FeatureReadbackV1(report, query, () => bytes));
  }
  const { bytes, report } = fixture();
  assert.throws(() => verifyMixedEg2FeatureReadbackV1(report, 'other', () => bytes));
  assert.throws(() => verifyMixedEg2FeatureReadbackV1(report, 'café', () => Buffer.from('other')));
});
