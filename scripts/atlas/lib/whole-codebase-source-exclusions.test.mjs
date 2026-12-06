import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

import {
  WHOLE_CODEBASE_EXCLUDE_GLOBS,
  buildRipgrepExcludeArgs,
  exclusionPolicyChecksum,
  proveRequiredRecurrenceExclusions,
} from './whole-codebase-source-exclusions.mjs';

test('exclusion policy covers known recurrence classes', () => {
  const proof = proveRequiredRecurrenceExclusions();
  assert.equal(proof.pass, true);
  assert.ok(Object.values(proof.classChecks).every(Boolean));
});

test('live-service and repair-backup trees are explicit exclusions', () => {
  assert.ok(WHOLE_CODEBASE_EXCLUDE_GLOBS.includes('**/qdrant-windows/**'));
  assert.ok(WHOLE_CODEBASE_EXCLUDE_GLOBS.includes('**/.svelte-error-fixes-backup/**'));

  const args = buildRipgrepExcludeArgs();
  assert.match(args, /--glob=!\*\*\/qdrant-windows\/\*\*/);
  assert.match(args, /--glob=!\*\*\/\.svelte-error-fixes-backup\/\*\*/);
});

test('tracked CMake output is excluded by the packet writer policy', () => {
  assert.ok(WHOLE_CODEBASE_EXCLUDE_GLOBS.includes('**/build-x64-cuda/**'));
  assert.ok(WHOLE_CODEBASE_EXCLUDE_GLOBS.includes('**/CMakeFiles/**'));
});

test('policy checksum is deterministic and revision-addressed', () => {
  const first = exclusionPolicyChecksum();
  const second = exclusionPolicyChecksum();
  assert.equal(first, second);
  assert.match(first, /^sha256:[0-9a-f]{64}$/);
});

test('ripgrep excludes named virtual environments but keeps ordinary source', () => {
  const root = mkdtempSync(join(tmpdir(), 'atlas-exclusions-'));
  try {
    for (const dir of ['.venv-cu130', '.venv_eg2', 'src/venv-helper']) {
      mkdirSync(join(root, dir), { recursive: true });
      writeFileSync(join(root, dir, 'module.py'), 'pass\n');
    }
    const result = spawnSync('rg', ['--files', '--hidden', '--no-ignore', ...WHOLE_CODEBASE_EXCLUDE_GLOBS.map((glob) => `--glob=!${glob}`)], { cwd: root, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(result.stdout.trim().replaceAll('\\', '/').split(/\r?\n/), ['src/venv-helper/module.py']);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
