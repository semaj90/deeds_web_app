import { test } from 'node:test';
import assert from 'node:assert/strict';
import { labelCandidatesV1 } from './label-task-function-candidates-v1.mjs';

test('labels by exact ref or frontend prefix, and leaves conflicts and misses null', () => {
  const row = (sourceRef) => ({ sourceRef, currentSourceRevision: 'sha256:aa' });
  const packet = (source_ref, feature_label, source_revision = null) => ({ source_ref, feature_label, source_revision });
  const out = labelCandidatesV1(
    [row('sveltekit-frontend/src/a.ts'), row('b.ts'), row('c.ts'), row('d.ts')],
    [packet('src/a.ts', 'auth', 'aa'), packet('b.ts', 'x'), packet('b.ts', 'y'), packet('c.ts', 'c.ts', 'bb')]);
  assert.deepEqual(out.map((r) => [r.featureLabel, r.featureLabelStatus, r.featureLabelRevision, r.featureLabelIsFileName]), [
    ['auth', 'RESOLVED', 'SAME', false],
    [null, 'CONFLICT', null, null],
    ['c.ts', 'RESOLVED', 'DIFFERENT', true],
    [null, 'NO_PACKET', null, null],
  ]);
});
