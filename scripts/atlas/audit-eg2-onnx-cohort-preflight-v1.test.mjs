import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const script = path.join(repoRoot, 'scripts', 'atlas', 'audit-eg2-onnx-cohort-preflight-v1.mjs');

test('rejects frame receipt paths outside .tmp/review before connecting to PostgreSQL', () => {
  const result = spawnSync(process.execPath, [script, '--frame-receipt=docs/reports/other.json'], {
    cwd: repoRoot,
    encoding: 'utf8',
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /FRAME_RECEIPT_MUST_BE_JSON_UNDER_TMP_REVIEW/);
  assert.doesNotMatch(result.stderr, /ECONNREFUSED|connect ETIMEDOUT/);
});

test('rejects traversal from .tmp/review before connecting to PostgreSQL', () => {
  const result = spawnSync(process.execPath, [script, '--frame-receipt=.tmp/review/../../docs/reports/other.json'], {
    cwd: repoRoot,
    encoding: 'utf8',
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /FRAME_RECEIPT_MUST_BE_JSON_UNDER_TMP_REVIEW/);
  assert.doesNotMatch(result.stderr, /ECONNREFUSED|connect ETIMEDOUT/);
});
