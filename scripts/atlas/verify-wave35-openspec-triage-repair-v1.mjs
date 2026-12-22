import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
const sha = b => createHash('sha256').update(b).digest('hex');
const dir = '.tmp/atlas/wave35-openspec-triage-repair-v1/';
const proposalBytes = readFileSync(dir + 'proposal.json');
const proposal = JSON.parse(proposalBytes);
const board = JSON.parse(readFileSync('.tmp/review/wave35-current-program-v2.json', 'utf8'));
const task = board.tasks.find(t => t.taskKey === proposal.taskKey);
if (!task || task.state !== 'OPEN' || !task.text.includes('3.2 Add replay fixtures')) throw Error('TASK_NOT_CURRENT');
const source = readFileSync(task.source);
if ('sha256:' + sha(source) !== board.source.sourceFileHashes[task.source] ||
    sha(readFileSync(proposal.target)) !== proposal.originalSha256 ||
    sha(readFileSync(dir + 'proposed.test.mjs')) !== proposal.proposedSha256 ||
    sha(readFileSync(dir + 'repair.patch')) !== proposal.patchSha256) throw Error('SOURCE_OR_PATCH_CHANGED');
const check = spawnSync('git', ['apply','--check',dir + 'repair.patch'], { encoding: 'utf8' });
if (check.status !== 0) throw Error('PATCH_NOT_APPLICABLE');
const tests = spawnSync(process.execPath, ['--test',dir + 'candidate.test.mjs'], { encoding: 'utf8' });
if (tests.status !== 0 || !/# fail 0\b/.test(tests.stdout)) throw Error('SCRATCH_TESTS_FAILED');
const report = { schema: 'atlas.wave35.openspec-triage-repair-readback.v1',
  taskKey: task.taskKey, taskSource: task.source, taskSourceSha256: sha(source),
  taskBlockHash: task.blockHash, gateState: task.gateState, proposalSha256: sha(proposalBytes),
  patchSha256: proposal.patchSha256, canonicalTargetUnchanged: true, patchCheck: true,
  scratchTestsPassed: true, testOutputSha256: sha(tests.stdout), independentCodeReview: false,
  executionGrant: null, taskClosed: false, productionAdmission: false, trainingEligible: false };
writeFileSync(dir + 'readback.json', JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(report));
