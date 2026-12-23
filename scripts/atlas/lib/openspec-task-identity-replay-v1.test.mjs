import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildSourceRows, canonicalJson } from '../index-openspec-task-sources-v1.mjs';
import { computeOpenSpecWorkspaceRevisionV1 } from '../audit-openspec-evidence-fabric-v1.mjs';
import { blockHash, taskBlock } from './wfu-metadata.mjs';
import { extractOpenSpecSourcePathRefsV1 } from './openspec-source-path-edges-v1.mjs';

const sha = value => 'sha256:' + createHash('sha256').update(value).digest('hex');
const seal = census => {
  const { checksum: _checksum, ...body } = census;
  return { ...body, checksum: sha(canonicalJson(body)) };
};
function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-task-replay-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const source = 'openspec/changes/example/tasks.md';
  const file = path.join(root, source);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const text = '- [ ] Verify 猫 and `src/猫.ts`\r\n  proof: reviewed\r\n';
  fs.writeFileSync(file, text);
  const lines = text.split(/\r?\n/);
  const hash = blockHash(taskBlock(lines, 0));
  const census = seal({
    schema: 'atlas.openspec-evidence-portfolio-census.v2',
    workspaceRevision: computeOpenSpecWorkspaceRevisionV1(root),
    summary: { uncheckedTasks: 1 },
    tasks: [{ archived: false, declaredChecked: false, taskRef: source + '#L1',
      sourceLine: 1, changeId: 'example', taskText: 'Verify 猫 and `src/猫.ts`',
      taskHash: hash, taskIdentity: { identityState: 'DERIVED_ID' }, canonicalTaskRef: 'example:1' }],
  });
  return { root, source, file, text, hash, census };
}

test('unchanged source produces stable task and snapshot identities', t => {
  const f = setup(t);
  assert.deepEqual(buildSourceRows(f.census, f.root), buildSourceRows(f.census, f.root));
});

test('task text and source checksum changes invalidate the frozen census', t => {
  const f = setup(t);
  fs.writeFileSync(f.file, f.text.replace('Verify', 'Replace'));
  assert.throws(() => buildSourceRows(f.census, f.root), /WORKSPACE_SNAPSHOT_STALE/);
  assert.throws(() => extractOpenSpecSourcePathRefsV1({
    task: { source: f.source, line: 1, blockHash: f.hash },
    sourceText: f.text.replace('Verify', 'Replace'), expectedTaskFileSha256: sha(f.text),
  }), /TASK_FILE_REVISION_MISMATCH/);
});

test('UTF-8 byte spans identify exact path and reject a moved block', t => {
  const f = setup(t);
  const task = { source: f.source, line: 1, blockHash: f.hash };
  const refs = extractOpenSpecSourcePathRefsV1({ task, sourceText: f.text, expectedTaskFileSha256: sha(f.text) });
  assert.equal(refs.length, 1);
  const r = refs[0];
  assert.equal(Buffer.from(f.text).subarray(r.evidenceStartByte, r.evidenceEndByte).toString(), 'src/猫.ts');
  assert.equal(sha(Buffer.from(f.text).subarray(r.evidenceStartByte, r.evidenceEndByte)).slice(7), r.evidenceSha256);
  const moved = '# Header\r\n' + f.text;
  assert.throws(() => extractOpenSpecSourcePathRefsV1({ task, sourceText: moved,
    expectedTaskFileSha256: sha(moved) }), /TASK_BLOCK_REVISION_MISMATCH/);
  const movedRefs = extractOpenSpecSourcePathRefsV1({ task: { ...task, line: 2 },
    sourceText: moved, expectedTaskFileSha256: sha(moved) });
  assert.notEqual(movedRefs[0].evidenceStartByte, r.evidenceStartByte);
});

test('workspace changes outside the task invalidate the old snapshot', t => {
  const f = setup(t);
  const before = buildSourceRows(f.census, f.root);
  const other = path.join(f.root, 'openspec/changes/example/proposal.md');
  fs.writeFileSync(other, '# New proposal\n');
  assert.throws(() => buildSourceRows(f.census, f.root), /WORKSPACE_SNAPSHOT_STALE/);
  const refreshed = seal({ ...f.census, workspaceRevision: computeOpenSpecWorkspaceRevisionV1(f.root) });
  const after = buildSourceRows(refreshed, f.root);
  assert.notEqual(after.workspaceRevision, before.workspaceRevision);
  assert.notEqual(after.snapshotId, before.snapshotId);
  assert.equal(after.rows[0].taskHash, before.rows[0].taskHash);
});
