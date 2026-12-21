import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveOpenSpecProgramTaskBindingV1 } from './openspec-workboard-task-ref-v1.mjs';

const hash = bytes => `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
test('binds only the pinned program, current source and unique task package', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'atlas-task-binding-'));
  try {
    const source = '# Tasks\n- [ ] Work\n';
    writeFileSync(path.join(root, 'tasks.md'), source);
    const task = { taskKey: 'change:1', stableKey: 'stable:1', state: 'OPEN', source: 'tasks.md', blockHash: hash('Work') };
    const board = { schema: 'atlas.openspec.workboard.v1', generatedAt: '2026-12-20T00:00:00Z',
      sourceFileHashes: { 'tasks.md': hash(source) }, taskInventory: [task] };
    writeFileSync(path.join(root, 'board.json'), JSON.stringify(board));
    const program = { schema: 'atlas.openspec-achievable-implementation-program.v1',
      source: { path: 'board.json', generatedAt: board.generatedAt, sourceFileHashes: board.sourceFileHashes },
      tasks: [task], workPackages: [{ id: 'pkg:1', taskKeys: ['change:1'] }] };
    const programPath = path.join(root, 'program.json');
    const bind = () => {
      const bytes = JSON.stringify(program);
      writeFileSync(programPath, bytes);
      return resolveOpenSpecProgramTaskBindingV1({ taskKey: 'change:1', workPackageId: 'pkg:1', programPath,
        programRevision: hash(bytes) }, { root });
    };
    assert.equal(bind().taskRevision, task.blockHash);
    assert.throws(() => resolveOpenSpecProgramTaskBindingV1({ programPath, programRevision: hash('wrong') }), /PROGRAM_REVISION_MISMATCH/);
    program.workPackages.push({ id: 'pkg:2', taskKeys: ['change:1'] });
    assert.throws(bind, /PROGRAM_TASK_PACKAGE_MISMATCH/);
    program.workPackages.pop();
    program.tasks = [{ ...task, blockHash: hash('other') }];
    assert.throws(bind, /PROGRAM_TASK_REVISION_MISMATCH/);
    program.tasks = [task];
    writeFileSync(path.join(root, 'tasks.md'), 'changed');
    assert.throws(bind, /WORKBOARD_SOURCE_FILE_REVISION_MISMATCH/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
