import { readFileSync, writeFileSync, mkdirSync, copyFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';

const sha = b => createHash('sha256').update(b).digest('hex');
const root = resolve('.tmp/atlas/wave35-openspec-triage-repair-v1');
const p = JSON.parse(readFileSync(root + '/proposal.json', 'utf8'));
const original = readFileSync(p.target);
const patch = readFileSync(root + '/repair.patch');
if (sha(original) !== p.originalSha256 || sha(patch) !== p.patchSha256) throw Error('STALE_PROPOSAL');
const scratch = root + '/isolated-replay';
mkdirSync(dirname(scratch + '/' + p.target), { recursive: true });
copyFileSync(p.target, scratch + '/' + p.target);
const env = { ...process.env, GIT_CEILING_DIRECTORIES: resolve('.tmp') };
const apply = spawnSync('git', ['apply', root + '/repair.patch'], { cwd: scratch, env, encoding: 'utf8' });
if (apply.status !== 0) throw Error('PATCH_APPLY_FAILED: ' + apply.stderr);
const applied = readFileSync(scratch + '/' + p.target);
const normalized = b => b.toString('utf8').replaceAll('\r\n', '\n');
const proposed = readFileSync(root + '/proposed.test.mjs');
if (sha(proposed) !== p.proposedSha256 || normalized(applied) !== normalized(proposed))
  throw Error('APPLIED_CONTENT_MISMATCH');
const adapted = applied.toString('utf8')
  .replaceAll("'./index-openspec-task-sources-v1.mjs'", "'../../../scripts/atlas/index-openspec-task-sources-v1.mjs'")
  .replaceAll("'./audit-openspec-evidence-fabric-v1.mjs'", "'../../../scripts/atlas/audit-openspec-evidence-fabric-v1.mjs'")
  .replaceAll("'./lib/wfu-metadata.mjs'", "'../../../scripts/atlas/lib/wfu-metadata.mjs'");
const candidatePath = root + '/isolated-replay.test.mjs';
writeFileSync(candidatePath, adapted);
const test = spawnSync(process.execPath, ['--test', candidatePath], { encoding: 'utf8', timeout: 60000 });
if (test.status !== 0) throw Error('ISOLATED_TEST_FAILED: ' + test.stdout + test.stderr);
if (sha(readFileSync(p.target)) !== p.originalSha256) throw Error('CANONICAL_TARGET_CHANGED');
const receipt = { schema: 'atlas.wave35.triage-patch-replay.v1', taskKey: p.taskKey,
  patchSha256: p.patchSha256, originalSha256: p.originalSha256, appliedSha256: sha(applied),
  proposedSha256: p.proposedSha256, lineEndingsIdentical: sha(applied) === p.proposedSha256,
  normalizedContentSha256: sha(normalized(applied)),
  testOutput: test.stdout.match(/^# (?:tests|pass|fail) .*$/gm), canonicalTargetUnchanged: true,
  executionGrant: null, taskClosed: false, productionAdmission: false, trainingEligible: false };
writeFileSync(root + '/isolated-patch-replay.json', JSON.stringify(receipt, null, 2) + '\n');
console.log(JSON.stringify(receipt));
