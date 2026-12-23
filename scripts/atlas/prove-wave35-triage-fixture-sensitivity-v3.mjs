import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';

const dir = '.tmp/atlas/wave35-openspec-triage-repair-v3';
const sha = b => createHash('sha256').update(b).digest('hex');
const owner = readFileSync('scripts/atlas/index-openspec-task-sources-v1.mjs', 'utf8');
const fixture = readFileSync(dir + '/applied.test.mjs', 'utf8');
const imports = owner.replaceAll("'./connection-config.mjs'", "'../../../scripts/atlas/connection-config.mjs'")
  .replaceAll("'./audit-openspec-evidence-fabric-v1.mjs'", "'../../../scripts/atlas/audit-openspec-evidence-fabric-v1.mjs'")
  .replaceAll("'./lib/wfu-metadata.mjs'", "'../../../scripts/atlas/lib/wfu-metadata.mjs'");
const cases = [
  { name: 'workspace-guard', needle: "if (computeOpenSpecWorkspaceRevisionV1(root) !== workspaceRevision) throw new Error('WORKSPACE_SNAPSHOT_STALE');" },
  { name: 'span-guard', needle: "if (!Number.isInteger(task.sourceLine) || task.sourceLine !== sourceLine) issues.push('SOURCE_LINE_MISMATCH');" },
  { name: 'task-text-guard', needle: "if (!sourceLineText.includes(task.taskText.trim())) {" },
  { name: 'block-hash-guard', needle: 'if (blockHash(taskBlock(lines, sourceLine - 1)) !== task.taskHash) {' }
];
const results = [];
for (const { name, needle } of cases) {
  if (imports.split(needle).length !== 2) throw Error('MUTATION_ANCHOR_INVALID:' + name);
  // The hash guard's condition is disabled while retaining its original block.
  const replacement = name === 'block-hash-guard' || name === 'task-text-guard' ? 'if (false) {' : '/* isolated mutation */';
  const mutant = imports.replace(needle, replacement);
  const modulePath = dir + '/mutant-' + name + '.mjs';
  const testPath = dir + '/mutant-' + name + '.test.mjs';
  writeFileSync(modulePath, mutant);
  writeFileSync(testPath, fixture.replaceAll("'../../../scripts/atlas/index-openspec-task-sources-v1.mjs'", `'./mutant-${name}.mjs'`));
  const run = spawnSync(process.execPath, ['--test', testPath], { encoding: 'utf8', timeout: 60000 });
  if (run.status !== 1 || !/# fail [1-9]/.test(run.stdout)) throw Error('MUTATION_NOT_DETECTED:' + name + ':' + run.stderr);
  results.push({ name, exitCode: run.status, failures: run.stdout.match(/^# fail .*$/m)?.[0],
    mutantSha256: sha(mutant), testOutputSha256: sha(run.stdout) });
}
const control = spawnSync(process.execPath, ['--test', dir + '/applied.test.mjs'], { encoding: 'utf8', timeout: 60000 });
if (control.status !== 0) throw Error('CONTROL_FAILED');
const receipt = { schema: 'atlas.wave35.triage-fixture-sensitivity.v1', ownerSha256: sha(owner),
  fixtureSha256: sha(fixture), results, control: control.stdout.match(/^# (?:tests|pass|fail) .*$/gm),
  isolatedMutationOnly: true, canonicalAuthority: false, executionGrant: null, taskClosed: false };
writeFileSync(dir + '/fixture-sensitivity.json', JSON.stringify(receipt, null, 2) + '\n');
console.log(JSON.stringify(receipt));
