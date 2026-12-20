import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

test('census deltas distinguish removed tasks, revisions and status changes', () => {
  const dir = mkdtempSync(join(tmpdir(), 'openspec-census-'));
  try {
    const task = (taskKey, blockHash, state = 'OPEN') => ({ taskKey, blockHash, state, source: 'openspec/changes/a/tasks.md' });
    const board = tasks => ({ schema: 'atlas.openspec.workboard.v1',
      sourceFileHashes: { 'openspec/changes/a/tasks.md': 'sha256:fixture' }, taskInventory: tasks });
    const a = join(dir, 'a.json'), b = join(dir, 'b.json'), out = join(dir, 'out.json');
    writeFileSync(a, JSON.stringify(board([task('a', '1'), task('b', '2'), task('c', '3')])));
    writeFileSync(b, JSON.stringify(board([task('a', '1', 'DONE'), task('b', '4'), task('d', '5')])));
    const run = () => spawnSync(process.execPath, ['scripts/atlas/audit-openspec-census-delta-v1.mjs', a, b, out], { encoding: 'utf8' });
    assert.equal(run().status, 0);
    assert.deepEqual(JSON.parse(readFileSync(out)).taskCounts,
      { added: 1, removed: 1, unchanged: 1, changed: 1, statusChanged: 1 });
    assert.notEqual(run().status, 0, 'must not overwrite an existing receipt');
    writeFileSync(b, JSON.stringify(board([task('a', '1'), task('a', '2')])));
    const invalid = run();
    assert.match(invalid.stderr, /DUPLICATE_OR_MISSING_TASK_KEY/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('identical source relocation preserves evidence without assuming a new task identity', () => {
  const dir = mkdtempSync(join(tmpdir(), 'openspec-relocation-'));
  try {
    const board = source => ({ schema: 'atlas.openspec.workboard.v1',
      sourceFileHashes: { [source]: 'sha256:same' },
      taskInventory: [{ taskKey: 'a:4', source, line: 4, blockHash: 'sha256:block', state: 'OPEN' }] });
    const a = join(dir, 'a.json'), b = join(dir, 'b.json'), out = join(dir, 'out.json');
    writeFileSync(a, JSON.stringify(board('openspec/changes/a/tasks.md')));
    writeFileSync(b, JSON.stringify(board('legal/openspec/changes/a/tasks.md')));
    const run = spawnSync(process.execPath, ['scripts/atlas/audit-openspec-census-delta-v1.mjs', a, b, out], { encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(JSON.parse(readFileSync(out)).relocatedTasks.length, 1);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
