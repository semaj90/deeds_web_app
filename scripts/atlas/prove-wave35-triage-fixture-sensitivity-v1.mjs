import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
const sha = b => createHash('sha256').update(b).digest('hex');
const ownerPath = resolve('scripts/atlas/index-openspec-task-sources-v1.mjs');
const original = readFileSync(ownerPath,'utf8');
const proposal = readFileSync('.tmp/atlas/wave35-openspec-triage-repair-v2/applied.test.mjs','utf8');
const dir = mkdtempSync(resolve('.tmp/atlas/wave35-fixture-sensitivity-'));
const ownerUrl = pathToFileURL(ownerPath).href;
const base = original.replace(/from '((?:\.\/)[^']+)'/g, (_,p) =>
  "from '" + pathToFileURL(resolve('scripts/atlas',p)).href + "'");
const test = proposal.replaceAll("'../../../scripts/atlas/index-openspec-task-sources-v1.mjs'",
  JSON.stringify(ownerUrl)).replaceAll("'../../../scripts/atlas/audit-openspec-evidence-fabric-v1.mjs'",
  JSON.stringify(pathToFileURL(resolve('scripts/atlas/audit-openspec-evidence-fabric-v1.mjs')).href))
  .replaceAll("'../../../scripts/atlas/lib/wfu-metadata.mjs'",
  JSON.stringify(pathToFileURL(resolve('scripts/atlas/lib/wfu-metadata.mjs')).href));
const guard = "if (computeOpenSpecWorkspaceRevisionV1(root) !== workspaceRevision) throw new Error('WORKSPACE_SNAPSHOT_STALE');";
const hashGuard = 'if (blockHash(taskBlock(lines, sourceLine - 1)) !== task.taskHash) {';
if (base.split(guard).length !== 2 || base.split(hashGuard).length !== 2) throw Error('OWNER_DRIFT');
const cases = [
  ['baseline', null, null],
  ['workspace-guard-disabled', base.replace(guard, '/* isolated mutation */'), 'a workspace change outside the task invalidates the frozen census'],
  ['hash-guard-disabled', base.replace(hashGuard, 'if (false) {'), 'a changed task block hash is excluded from the row manifest']
];
const results = [];
for (const [name, mutant, pattern] of cases) {
  const testPath = resolve(dir,name + '.test.mjs');
  let source = test;
  if (mutant) {
    const modulePath = resolve(dir,name + '.mjs');
    writeFileSync(modulePath,mutant,{flag:'wx'});
    source = source.replaceAll(JSON.stringify(ownerUrl),JSON.stringify(pathToFileURL(modulePath).href));
  }
  writeFileSync(testPath,source,{flag:'wx'});
  const args = ['--test','--test-reporter=tap',...(pattern ? ['--test-name-pattern=' + pattern] : []),testPath];
  const run = spawnSync(process.execPath,args,{encoding:'utf8',timeout:60000});
  if (run.error || run.signal || (!pattern && (run.status !== 0 || !/# pass 13\b/.test(run.stdout))) ||
    (pattern && (run.status !== 1 || !/# fail 1\b/.test(run.stdout) || !run.stdout.includes('not ok 1 - ' + pattern))))
    throw Error('SENSITIVITY_UNEXPECTED:' + name);
  results.push({name,exitCode:run.status,outputSha256:sha(run.stdout),expectedFailure:!!pattern});
}
if (sha(readFileSync(ownerPath)) !== sha(original)) throw Error('CANONICAL_OWNER_CHANGED');
const receipt = {schema:'atlas.wave35.fixture-sensitivity.v1',ownerSha256:sha(original),
  proposalSha256:sha(proposal),results,scratchDirectory:dir,canonicalFilesChanged:false,
  executionGrant:null,taskClosed:false,productionAdmission:false};
writeFileSync('.tmp/review/wave35-triage-fixture-sensitivity-v1.json',JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({cases:results.length,baselinePassed:13,mutationsDetected:2}));
