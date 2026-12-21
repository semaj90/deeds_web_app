import test from 'node:test';
import assert from 'node:assert/strict';
import { selectMatchingCodeWorkspaceV1 } from './mixed-workspace-selection-v1.mjs';

test('code selection requires the same qualified workspace revision', () => {
  const workspace = 'sha256:' + 'a'.repeat(64);
  const map = { workspaceRevision: workspace };
  const authority = { status: 'TRUSTED', workspaceRevision: workspace };
  const sourceFileRevision = 'sha256:' + 'b'.repeat(64);
  const task = { workspaceRevision: workspace, taskStableKey: 'task', taskRevision: 'rev', sourceFileRevision, sourcePath: 'openspec/tasks.md' };
  const binding = { status: 'CURRENT', taskBinding: { logicalTaskKey: 'task', taskRevision: 'rev', sourceFileSha256: sourceFileRevision,
    sourceRef: task.sourcePath, workboardSnapshotSha256: workspace } };
  assert.deepEqual(selectMatchingCodeWorkspaceV1(map, workspace, authority, binding, task), { universeKind: 'PACKET_CANDIDATE', ordinalMap: map });
  assert.equal(selectMatchingCodeWorkspaceV1(map, workspace), null);
  assert.equal(selectMatchingCodeWorkspaceV1(map, workspace, { status: 'UNAVAILABLE', workspaceRevision: workspace }), null);
  assert.equal(selectMatchingCodeWorkspaceV1(map, 'sha256:' + 'b'.repeat(64), authority), null);
  assert.equal(selectMatchingCodeWorkspaceV1(map, workspace, authority, { ...binding, status: 'STALE' }, task), null);
  assert.equal(selectMatchingCodeWorkspaceV1(map, workspace, authority, binding, { ...task, taskRevision: 'other' }), null);
  assert.equal(selectMatchingCodeWorkspaceV1(map, workspace, authority, binding, { ...task, sourceFileRevision: 'other' }), null);
  assert.equal(selectMatchingCodeWorkspaceV1({ workspaceRevision: 'unknown' }, 'unknown'), null);
  assert.equal(selectMatchingCodeWorkspaceV1(null, workspace), null);
});
