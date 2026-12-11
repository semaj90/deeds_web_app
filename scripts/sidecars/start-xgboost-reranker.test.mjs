import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const launcher = fileURLToPath(new URL('./start-xgboost-reranker.mjs', import.meta.url));

for (const args of [[], ['--dry-run'], ['--train-only']]) {
  test(`retired launcher refuses ${args.length ? args.join(' ') : 'default'} execution without side effects`, () => {
    const result = spawnSync(process.execPath, [launcher, ...args], { encoding: 'utf8', timeout: 3000 });
    assert.equal(result.status, 2);
    assert.match(result.stderr, /LEGACY_XGBOOST_LAUNCHER_DISABLED/);
    assert.match(result.stderr, /No database connection, feature export, model training, or server startup was attempted/);
    assert.doesNotMatch(result.stderr, /ECONNREFUSED|password authentication failed/);
  });
}

test('retired launcher help explains the governed replacement without starting it', () => {
  const result = spawnSync(process.execPath, [launcher, '--help'], { encoding: 'utf8', timeout: 3000 });
  assert.equal(result.status, 0);
  assert.match(result.stdout, /train-xgboost-reranker\.py --dry-run/);
  assert.doesNotMatch(result.stdout, /DATABASE_URL|legal_ai_db|123456/);
});
