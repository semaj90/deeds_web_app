// Runs the real batch builder as a subprocess. Proves --apply refuses before any database access:
// DATABASE_URL points at a closed port, so reaching the DB would fail with a connection error instead.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, unlinkSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const BUILDER = 'scripts/atlas/build-eg2-index-batch-v1.mts';
const CONFIRM = '--confirm-eg2-canonical-write-v1=AUTHORIZE_EG2_CANONICAL_WRITE_V1';
const REAL_ADMISSION = 'docs/reports/workspace-revision-tournament-admission-v1.json';

function runApply(extraArgs, extraEnv = {}) {
  const env = { ...process.env, DATABASE_URL: 'postgresql://x:x@127.0.0.1:1/x', ...extraEnv };
  if (!('ATLAS_ADMITTED_WORKSPACE_REVISION' in extraEnv)) delete env.ATLAS_ADMITTED_WORKSPACE_REVISION;
  const res = spawnSync(process.execPath, [path.join(root, 'node_modules/tsx/dist/cli.mjs'), BUILDER, '--apply', ...extraArgs], {
    cwd: root, env, encoding: 'utf8', timeout: 120_000,
  });
  return { ...res, receipt: res.stdout.includes('{') ? JSON.parse(res.stdout.slice(res.stdout.indexOf('{'))) : null };
}

function assertBlocked(res, blocker) {
  assert.equal(res.status, 2, res.stderr);
  assert.equal(res.receipt.writesPerformed, false);
  assert.equal(res.receipt.databaseConnected, false);
  assert.equal(res.receipt.workerStarted, false);
  assert.match(res.receipt.blockers[0], blocker);
  assert.doesNotMatch(res.stderr, /ECONNREFUSED/);
}

test('apply without the confirmation token is refused', () => {
  assertBlocked(runApply([]), /CANONICAL_WRITE_CONFIRMATION_REQUIRED|ADMISSION_SCOPE_NOT_CANONICAL_WRITE/);
});

test('apply with a tournament-only admission is refused', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'eg2-admission-'));
  const file = path.join(dir, 'admission.json');
  const admission = JSON.parse(readFileSync(path.join(root, REAL_ADMISSION), 'utf8'));
  writeFileSync(file, JSON.stringify({ ...admission, approval: { ...admission.approval, scope: 'TOURNAMENT_SOURCE_AUTHORITY_ONLY' } }));
  try {
    assertBlocked(runApply([`--admission=${file}`, CONFIRM, '--actor-id=fixture']), /ADMISSION_SCOPE_NOT_CANONICAL_WRITE/);
  } finally {
    unlinkSync(file);
    rmdirSync(dir);
  }
});

test('apply with canonical source scope but no task id is refused before database access', () => {
  assertBlocked(runApply([CONFIRM, '--actor-id=fixture']), /EG2_TASK_ID_REQUIRED/);
});

test('apply with the confirmation token but no operator pin is refused', () => {
  assertBlocked(runApply([CONFIRM, '--actor-id=fixture', '--task-id=fixture-task']), /EG2_WORKSPACE_AUTHORITY_UNAVAILABLE:NO_OPERATOR_PIN|ADMISSION_/);
});

test('apply with a pin but no exclusive GPU lease is refused before database access', () => {
  assertBlocked(
    runApply(
      [CONFIRM, '--actor-id=fixture', '--task-id=fixture-task'],
      { ATLAS_ADMITTED_WORKSPACE_REVISION: 'a'.repeat(64) },
    ),
    /EG2_GPU_LEASE_OWNER_REQUIRED/,
  );
});
