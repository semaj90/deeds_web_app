import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
const sha = b => createHash('sha256').update(b).digest('hex');
const target = 'scripts/atlas/index-openspec-task-sources-v1.test.mjs';
const original = readFileSync(target, 'utf8');
const out = resolve('.tmp/atlas/wave35-openspec-triage-repair-v1');
mkdirSync(out, { recursive: true });
const extra = `
test('task source edits invalidate a previously frozen census', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'openspec-identity-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, 'openspec/changes/example/tasks.md');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '- [ ] Add a deterministic test\\n');
  const census = makeCensus(root);
  assert.equal(buildSourceRows(census, root).rows.length, 1);
  fs.writeFileSync(file, '- [ ] Add a different test\\n');
  assert.throws(() => buildSourceRows(census, root), /WORKSPACE_SNAPSHOT_STALE/);
});

test('moving a task preserves its block hash but changes its source snapshot', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'openspec-identity-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, 'openspec/changes/example/tasks.md');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '- [ ] Add a deterministic test\\n');
  const first = makeCensus(root);
  const before = buildSourceRows(first, root);
  fs.writeFileSync(file, '# Tasks\\n- [ ] Add a deterministic test\\n');
  const moved = makeCensus(root, 'openspec/changes/example/tasks.md#L2');
  moved.tasks[0].sourceLine = 2;
  moved.tasks[0].taskText = 'Add a deterministic test';
  const movedLines = fs.readFileSync(file, 'utf8').split(/\\r?\\n/);
  moved.tasks[0].taskHash = blockHash(taskBlock(movedLines, 1));
  const { checksum, ...body } = moved;
  moved.checksum = digest(canonicalJson(body));
  const after = buildSourceRows(moved, root);
  assert.equal(first.tasks[0].taskHash, moved.tasks[0].taskHash);
  assert.notEqual(before.snapshotId, after.snapshotId);
  assert.throws(() => buildSourceRows(first, root), /WORKSPACE_SNAPSHOT_STALE/);
});
`;
const candidate = original + extra;
writeFileSync(out + '/candidate.test.mjs', candidate.replaceAll(
  "'./index-openspec-task-sources-v1.mjs'", "'../../../scripts/atlas/index-openspec-task-sources-v1.mjs'")
  .replaceAll("'./audit-openspec-evidence-fabric-v1.mjs'", "'../../../scripts/atlas/audit-openspec-evidence-fabric-v1.mjs'")
  .replaceAll("'./lib/wfu-metadata.mjs'", "'../../../scripts/atlas/lib/wfu-metadata.mjs'"));
writeFileSync(out + '/original.test.mjs', original);
writeFileSync(out + '/proposed.test.mjs', candidate);
const diff = spawnSync('git', ['diff','--no-index','--',out + '/original.test.mjs',out + '/proposed.test.mjs'], { encoding: 'utf8' });
if (diff.status !== 1) throw Error('DIFF_FAILED');
const patch = diff.stdout.replace(/^diff --git .*$/m, 'diff --git a/' + target + ' b/' + target)
  .replace(/^--- .*$/m, '--- a/' + target).replace(/^\+\+\+ .*$/m, '+++ b/' + target);
writeFileSync(out + '/repair.patch', patch);
const receipt = { schema: 'atlas.wave35.openspec-triage-repair.v1',
  taskKey: 'parent-atlas-openspec-task-triage-pipeline:41', taskId: '3.2', target,
  originalSha256: sha(original), proposedSha256: sha(candidate), patchSha256: sha(patch),
  scope: 'ISOLATED_TEST_PROPOSAL', executionGrant: null, canonicalFilesChanged: false,
  taskClosed: false, productionAdmission: false, trainingEligible: false };
writeFileSync(out + '/proposal.json', JSON.stringify(receipt,null,2) + '\n');
console.log(JSON.stringify(receipt));
