import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, symlinkSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { blockHash, taskBlock } from './wfu-metadata.mjs';
import { readbackCurrentTaskCardsV1 } from './readback-current-task-cards-v1.mjs';

test('qualifies exact current file and task block bytes only', () => {
  const root = mkdtempSync(join(tmpdir(), 'atlas-task-readback-'));
  try {
    const source = '- [ ] ABC-1 Test café\r\n';
    writeFileSync(join(root, 'tasks.md'), source);
    const revision = 'sha256:' + createHash('sha256').update(source).digest('hex');
    const card = { retrievalState: 'CURRENT', sourcePath: 'tasks.md', sourceLine: 1,
      taskRevision: blockHash(taskBlock(source.split(/\r?\n/), 0)) };
    const result = readbackCurrentTaskCardsV1({ root, taskFileHashes: { 'tasks.md': revision }, cards: [
      card, { ...card, taskRevision: 'sha256:bad' }, { ...card, sourcePath: '../outside.md' },
      { ...card, sourcePath: 'missing.md' }, { ...card, retrievalState: 'WAITING' },
    ] });
    assert.deepEqual(result.accepted, [card]);
    assert.deepEqual(result.rejected, { staleFile: 0, staleBlock: 1, invalidPath: 1, missingFile: 1 });
    assert.equal(readbackCurrentTaskCardsV1({ root, cards: [card], taskFileHashes: {} }).rejected.staleFile, 1);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('rejects a source path that resolves outside the workspace through a junction', (t) => {
  const parent = mkdtempSync(join(tmpdir(), 'atlas-task-junction-'));
  try {
    const root = join(parent, 'workspace');
    const outside = join(parent, 'outside');
    mkdirSync(root); mkdirSync(outside);
    writeFileSync(join(outside, 'tasks.md'), '- [ ] ABC-1 Outside\n');
    try { symlinkSync(outside, join(root, 'linked'), process.platform === 'win32' ? 'junction' : 'dir'); }
    catch (error) { if (error.code === 'EPERM') { t.skip('symlink unavailable'); return; } throw error; }
    const result = readbackCurrentTaskCardsV1({ root, cards: [{ retrievalState: 'CURRENT', sourcePath: 'linked/tasks.md' }], taskFileHashes: {} });
    assert.equal(result.rejected.invalidPath, 1);
    assert.equal(result.accepted.length, 0);
  } finally { rmSync(parent, { recursive: true, force: true }); }
});
