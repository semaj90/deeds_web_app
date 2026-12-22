import { readFileSync, writeFileSync, mkdirSync, copyFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';

const sha = b => createHash('sha256').update(b).digest('hex');
const normalize = b => b.toString('utf8').replaceAll('\r\n', '\n');
const dir = '.tmp/atlas/wave35-openspec-triage-repair-v2';
const receiptBytes = readFileSync(dir + '/receipt.json');
const proposal = JSON.parse(receiptBytes);
const target = 'scripts/atlas/index-openspec-task-sources-v1.test.mjs';
const original = readFileSync(target);
const patch = readFileSync(dir + '/repair.patch');
if (sha(normalize(original)) !== proposal.originalSha256 || sha(patch) !== proposal.patchSha256 ||
    sha(readFileSync(proposal.taskSource)) !== proposal.taskSourceSha256 ||
    sha(readFileSync(dir + '/proposed.test.mjs')) !== proposal.proposedSha256) throw Error('PROPOSAL_STALE');
const scratch = resolve(dir + '/applied');
mkdirSync(dirname(scratch + '/' + target), { recursive: true });
copyFileSync(target, scratch + '/' + target);
const apply = spawnSync('git', ['apply', '--ignore-space-change', resolve(dir + '/repair.patch')], {
  cwd: scratch, env: { ...process.env, GIT_CEILING_DIRECTORIES: resolve('.tmp') }, encoding: 'utf8'
});
if (apply.status !== 0) throw Error('SCRATCH_APPLY_FAILED: ' + apply.stderr);
const applied = readFileSync(scratch + '/' + target);
if (normalize(applied) !== normalize(readFileSync(dir + '/proposed.test.mjs'))) throw Error('APPLIED_CONTENT_MISMATCH');
const adapted = normalize(applied).replaceAll("'./index-openspec-task-sources-v1.mjs'", "'../../../scripts/atlas/index-openspec-task-sources-v1.mjs'")
  .replaceAll("'./audit-openspec-evidence-fabric-v1.mjs'", "'../../../scripts/atlas/audit-openspec-evidence-fabric-v1.mjs'")
  .replaceAll("'./lib/wfu-metadata.mjs'", "'../../../scripts/atlas/lib/wfu-metadata.mjs'");
const testPath = dir + '/applied.test.mjs';
writeFileSync(testPath, adapted);
const test = spawnSync(process.execPath, ['--test', testPath], { encoding: 'utf8', timeout: 60000 });
if (test.status !== 0 || !/# fail 0\b/.test(test.stdout) || sha(readFileSync(target)) !== sha(original)) throw Error('REPLAY_FAILED');
const result = { schema: 'atlas.wave35.triage-independent-readback.v2', taskKey: proposal.taskKey,
  proposalSha256: sha(receiptBytes), patchSha256: sha(patch), appliedSha256: sha(applied),
  normalizedContentMatches: true, canonicalTargetUnchanged: true,
  testSummary: test.stdout.match(/^# (?:tests|pass|fail) .*$/gm),
  executionGrant: null, independentHumanReview: false, taskClosed: false, productionAdmission: false, trainingEligible: false };
writeFileSync(dir + '/readback.json', JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify(result));
