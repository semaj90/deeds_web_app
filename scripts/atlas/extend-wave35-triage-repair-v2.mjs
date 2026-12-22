import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { buildSourceRows } from './index-openspec-task-sources-v1.mjs';

const sha = b => createHash('sha256').update(b).digest('hex');
const base = '.tmp/atlas/wave35-openspec-triage-repair-v1';
const out = '.tmp/atlas/wave35-openspec-triage-repair-v2';
const proposal = JSON.parse(readFileSync(base + '/proposal.json', 'utf8'));
const board = JSON.parse(readFileSync('.tmp/review/wave35-current-program-v2.json', 'utf8'));
const task = board.tasks.find(t => t.taskKey === proposal.taskKey);
if (!task || task.state !== 'OPEN' || task.executionState !== 'ACTIONABLE' || task.declaredDependencies.length ||
    'sha256:' + sha(readFileSync(task.source)) !== board.source.sourceFileHashes[task.source] ||
    sha(readFileSync(proposal.target)) !== proposal.originalSha256) throw Error('TASK_OR_SOURCE_NOT_CURRENT');
const original = readFileSync(proposal.target, 'utf8').replaceAll('\r\n', '\n');
const prior = readFileSync(base + '/proposed.test.mjs', 'utf8').replaceAll('\r\n', '\n');
if (sha(readFileSync(base + '/proposed.test.mjs')) !== proposal.proposedSha256) throw Error('PRIOR_PROPOSAL_CHANGED');
const extra = `
test('unchanged source retains the same row and snapshot identities', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'openspec-stable-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, 'openspec/changes/example/tasks.md');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '- [ ] Add a deterministic test\\n');
  const census = makeCensus(root);
  assert.deepEqual(buildSourceRows(census, root), buildSourceRows(census, root));
});

test('a workspace change outside the task invalidates the frozen census', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'openspec-workspace-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, 'openspec/changes/example/tasks.md');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '- [ ] Add a deterministic test\\n');
  const census = makeCensus(root);
  fs.writeFileSync(path.join(path.dirname(file), 'proposal.md'), '# Changed proposal\\n');
  assert.throws(() => buildSourceRows(census, root), /WORKSPACE_SNAPSHOT_STALE/);
});

test('a changed task block hash is excluded from the row manifest', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'openspec-hash-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, 'openspec/changes/example/tasks.md');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '- [ ] Add a deterministic test\\n');
  const census = makeCensus(root);
  census.tasks[0].taskHash = digest('different block');
  const { checksum, ...body } = census;
  census.checksum = digest(canonicalJson(body));
  const plan = buildSourceRows(census, root);
  assert.equal(plan.rows.length, 0);
  assert.ok(plan.invalid[0].issues.includes('SOURCE_TASK_HASH_MISMATCH'));
});

test('a mismatched source span is excluded from the row manifest', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'openspec-span-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, 'openspec/changes/example/tasks.md');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '- [ ] Add a deterministic test\\n');
  const census = makeCensus(root);
  census.tasks[0].sourceLine = 2;
  const { checksum, ...body } = census;
  census.checksum = digest(canonicalJson(body));
  const plan = buildSourceRows(census, root);
  assert.equal(plan.rows.length, 0);
  assert.ok(plan.invalid[0].issues.includes('SOURCE_LINE_MISMATCH'));
});
`;
mkdirSync(out, { recursive: true });
const candidate = prior + extra;
writeFileSync(out + '/proposed.test.mjs', candidate);
const adapted = candidate.replaceAll("'./index-openspec-task-sources-v1.mjs'", "'../../../scripts/atlas/index-openspec-task-sources-v1.mjs'")
  .replaceAll("'./audit-openspec-evidence-fabric-v1.mjs'", "'../../../scripts/atlas/audit-openspec-evidence-fabric-v1.mjs'")
  .replaceAll("'./lib/wfu-metadata.mjs'", "'../../../scripts/atlas/lib/wfu-metadata.mjs'");
writeFileSync(out + '/isolated.test.mjs', adapted);
const test = spawnSync(process.execPath, ['--test', out + '/isolated.test.mjs'], { encoding: 'utf8', timeout: 60000 });
if (test.status !== 0) throw Error('ISOLATED_TEST_FAILED: ' + test.stdout + test.stderr);
const patch = spawnSync('git', ['diff', '--no-index', '--', proposal.target, out + '/proposed.test.mjs'], { encoding: 'utf8' });
if (patch.status !== 1) throw Error('DIFF_FAILED');
const normalizedPatch = patch.stdout.replace(/^diff --git .*$/m, `diff --git a/${proposal.target} b/${proposal.target}`)
  .replace(/^--- .*$/m, `--- a/${proposal.target}`).replace(/^\+\+\+ .*$/m, `+++ b/${proposal.target}`);
writeFileSync(out + '/repair.patch', normalizedPatch);
const check = spawnSync('git', ['apply', '--check', out + '/repair.patch'], { encoding: 'utf8' });
if (check.status !== 0 || sha(readFileSync(proposal.target)) !== proposal.originalSha256) throw Error('PATCH_OR_SOURCE_CHANGED: ' + check.stderr);
const receipt = { schema: 'atlas.wave35.triage-repair.v2', taskKey: task.taskKey, taskState: task.state,
  executionState: task.executionState, gateState: task.gateState, taskSource: task.source,
  taskSourceSha256: sha(readFileSync(task.source)), originalSha256: sha(original),
  proposedSha256: sha(candidate), patchSha256: sha(normalizedPatch), priorProposalSha256: sha(readFileSync(base + '/proposal.json')),
  testSummary: test.stdout.match(/^# (?:tests|pass|fail) .*$/gm), patchCheck: true,
  canonicalTargetUnchanged: true, executionGrant: null, taskClosed: false, productionAdmission: false, trainingEligible: false };
writeFileSync(out + '/receipt.json', JSON.stringify(receipt, null, 2) + '\n');
console.log(JSON.stringify(receipt));
