import test from 'node:test';
import assert from 'node:assert/strict';
import { candidatePaths, classifyRegisteredFile } from './audit-symbol-registry-worktree-freshness-v1.mjs';

const R = 'sha256:aa';
const OTHER = 'sha256:bb';

test('candidatePaths adds the frontend namespace only when not already present', () => {
  assert.deepEqual(candidatePaths('src/app.d.ts'), ['src/app.d.ts', 'sveltekit-frontend/src/app.d.ts']);
  assert.deepEqual(candidatePaths('sveltekit-frontend/src/x.ts'), ['sveltekit-frontend/src/x.ts']);
  assert.deepEqual(candidatePaths('scripts\\a.mjs'), ['scripts/a.mjs', 'sveltekit-frontend/scripts/a.mjs']);
});

test('missing file', () => {
  const r = classifyRegisteredFile({ revision: R, maxByteEnd: 1, candidates: [{ path: 'a', exists: false }] });
  assert.equal(r.status, 'MISSING_FILE');
});

test('exactly one byte match is CURRENT at that path', () => {
  const r = classifyRegisteredFile({
    revision: R,
    maxByteEnd: 10,
    candidates: [
      { path: 'src/a.ts', exists: true, revision: OTHER, byteLength: 50 },
      { path: 'sveltekit-frontend/src/a.ts', exists: true, revision: R, byteLength: 50 },
    ],
  });
  assert.deepEqual(r, { status: 'CURRENT', resolvedPath: 'sveltekit-frontend/src/a.ts' });
});

test('two byte matches are ambiguous, never resolved', () => {
  const c = { exists: true, revision: R, byteLength: 50 };
  const r = classifyRegisteredFile({ revision: R, maxByteEnd: 10, candidates: [{ path: 'a', ...c }, { path: 'b', ...c }] });
  assert.deepEqual(r, { status: 'AMBIGUOUS_NAMESPACE', resolvedPath: null });
});

test('span beyond current length is flagged even when bytes match', () => {
  const r = classifyRegisteredFile({ revision: R, maxByteEnd: 51, candidates: [{ path: 'a', exists: true, revision: R, byteLength: 50 }] });
  assert.equal(r.status, 'SPAN_OUT_OF_RANGE');
});

test('single changed file is STALE; two changed candidates are AMBIGUOUS_STALE', () => {
  const one = classifyRegisteredFile({ revision: R, maxByteEnd: 1, candidates: [{ path: 'a', exists: true, revision: OTHER, byteLength: 5 }] });
  assert.deepEqual(one, { status: 'STALE', resolvedPath: 'a' });
  const two = classifyRegisteredFile({
    revision: R,
    maxByteEnd: 1,
    candidates: [
      { path: 'a', exists: true, revision: OTHER, byteLength: 5 },
      { path: 'b', exists: true, revision: OTHER, byteLength: 5 },
    ],
  });
  assert.equal(two.status, 'AMBIGUOUS_STALE');
});
