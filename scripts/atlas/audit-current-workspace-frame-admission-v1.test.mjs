import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const script = path.join(repoRoot, 'scripts', 'atlas', 'audit-current-workspace-frame-admission-v1.mjs');

test('rejects cohort lineage outside .tmp/review', () => {
  const result = spawnSync(process.execPath, [script, '--cohort-lineage=docs/reports/other.json', '--output=.tmp/review/frame-invalid-path-test.json'], {
    cwd: repoRoot,
    encoding: 'utf8',
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /COHORT_LINEAGE_MUST_BE_JSON_UNDER_TMP_REVIEW/);
});

test('rejects cohort lineage traversal out of .tmp/review', () => {
  const result = spawnSync(process.execPath, [script, '--cohort-lineage=.tmp/review/..\\..\\docs\\reports\\other.json', '--output=.tmp/review/frame-invalid-path-test.json'], {
    cwd: repoRoot,
    encoding: 'utf8',
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /COHORT_LINEAGE_MUST_BE_JSON_UNDER_TMP_REVIEW/);
});
