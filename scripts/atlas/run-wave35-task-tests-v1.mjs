#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { spawnSync, execFileSync } from 'node:child_process';
import { owners } from './audit-crime-scene-task-owners-wave35-v1.mjs';
import { computeOpenSpecWorkspaceRevisionV1 } from './audit-openspec-evidence-fabric-v1.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const dir = process.argv[2];
if (!/^\.tmp\/review\/[\w-]+$/.test(dir)) throw new Error('REVIEW_DIRECTORY_REQUIRED');
const taskFile = 'legal/openspec/changes/crime-scene-reconstruction/tasks.md';
const cwd = path.join(root, 'sveltekit-frontend');
const read = f => fs.readFileSync(path.resolve(root, f));
const hash = f => 'sha256:' + createHash('sha256').update(read(f)).digest('hex');
const write = (name, value) => fs.writeFileSync(path.resolve(root, dir, name), JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });
const report = JSON.parse(read(dir + '/owners.json'));
const catalog = JSON.parse(read(dir + '/catalog.json'));
if (report.inputSha256 !== hash(dir + '/catalog.json') || catalog.sourceFiles[taskFile] !== hash(taskFile)
    || report.results.length !== owners.length || report.workspaceRevision !== catalog.workspaceContentRevision) throw new Error('INVALID_OWNER_CENSUS');
const handoff = [
  'src/lib/components/reconstruction/SceneSplatPanel.spec.ts',
  'src/lib/reconstruction/gan-validation-gate.spec.ts',
  'src/lib/reconstruction/scene-camera-spline-v1.spec.ts'
].map(p => 'sveltekit-frontend/' + p);
const specs = new Set(handoff);
const files = new Set([taskFile, dir + '/owners.json', dir + '/catalog.json', dir + '/index.ndjson',
  'scripts/atlas/gan-validation-hook.mjs', 'scripts/atlas/run-wave35-task-tests-v1.mjs',
  'scripts/atlas/audit-crime-scene-task-owners-wave35-v1.mjs',
  'sveltekit-frontend/src/lib/components/reconstruction/SceneSplatPanel.svelte',
  'sveltekit-frontend/src/lib/reconstruction/scene-camera-spline-v1.ts']);
const tasks = [];
for (const entry of owners) {
  const row = report.results.find(r => r.taskId === entry.taskId);
  if (!row || !row.currentTaskRef || !row.currentTaskBlockSha256) throw new Error('UNBOUND_TASK:' + entry.taskId);
  const implementationOwners = entry.sourcePaths.map(p => {
    const source = row.owners.find(o => o.path === p);
    if (!source || source.sha256 !== hash(p) || source.sourceRevision !== source.sha256
        || source.workspaceRevision !== report.workspaceRevision) throw new Error('UNBOUND_OWNER:' + p);
    files.add(p);
    return { path: p, sha256: source.sha256, parser: source.status };
  });
  // Only the locally reviewed unit suite allowlist is executable, never paths from a report.
  const testFiles = entry.testPaths.filter(p => p.startsWith('sveltekit-frontend/src/') && p.endsWith('.spec.ts') && !p.includes('.integration.')).map(p => {
    const specSha256 = hash(p);
    if (!row.testCandidates.some(s => s.path === p && s.sha256 === specSha256)) throw new Error('UNBOUND_SPEC:' + p);
    specs.add(p);
    return { path: p, specSha256 };
  });
  tasks.push({ taskId: entry.taskId, taskRef: row.currentTaskRef, taskBlockSha256: row.currentTaskBlockSha256,
    testFiles, implementationOwners, implementationStatus: row.ownerStatus, scope: 'CANDIDATE_SUITES_ONLY' });
}
const snapshot = () => ({
  head: execFileSync('git', ['rev-parse','HEAD'], { cwd: root, encoding: 'utf8' }).trim(),
  workspaceRevision: computeOpenSpecWorkspaceRevisionV1(root),
  files: Object.fromEntries([...files, ...specs].map(f => [f, hash(f)]))
});
const before = snapshot();
if (before.workspaceRevision !== report.workspaceRevision || before.files[taskFile] !== catalog.sourceFiles[taskFile]) throw new Error('STALE_CENSUS');
const vitestJson = dir + '/vitest.json';
if (fs.existsSync(path.join(root, vitestJson))) throw new Error('RAW_RECEIPT_EXISTS');
const args = ['node_modules/vitest/vitest.mjs', 'run', '--reporter=json', '--outputFile=' + path.resolve(root, vitestJson),
  '--maxWorkers=1', '--minWorkers=1', ...[...specs].map(f => path.relative(cwd, path.resolve(root, f)).replaceAll('\\','/'))];
const command = { cwd: 'sveltekit-frontend', executable: process.execPath, args };
write('before.json', { command, before, started: new Date().toISOString() });
const result = spawnSync(process.execPath, args, { cwd, encoding: 'utf8', timeout: 240000, maxBuffer: 8 * 1024 * 1024 });
const after = snapshot();
write('after.json', { after, finished: new Date().toISOString(), exitCode: result.status, error: result.error?.message,
  signal: result.signal, stdout: result.stdout, stderr: result.stderr });
if (JSON.stringify(before) !== JSON.stringify(after)) throw new Error('FILES_CHANGED_DURING_TESTS');
if (result.status !== 0) throw new Error('TEST_RUN_FAILED:' + result.status);
const raw = JSON.parse(read(vitestJson));
const suites = new Map(raw.testResults.map(s => [path.relative(root, s.name).replaceAll('\\','/'), s]));
if (!raw.success || raw.testResults.length !== specs.size || suites.size !== specs.size || [...specs].some(p => !suites.has(p))) throw new Error('SUITE_SET_MISMATCH');
for (const t of tasks) {
  const cases = t.testFiles.flatMap(s => suites.get(s.path).assertionResults);
  t.assertionsPassed = cases.filter(c => c.status === 'passed').length;
  t.assertionsTotal = cases.length;
}
write('validation.json', { schema:'atlas.crime-scene-task-validation.v1', authority:'OBSERVATION_ONLY',
  canonicalAuthority:false, writesPerformed:false, taskCheckboxesChanged:false, workspaceRevision:before.workspaceRevision,
  inputs: { taskFile, taskFileSha256:before.files[taskFile], vitestJson, vitestJsonSha256:hash(vitestJson),
    before:dir + '/before.json', beforeSha256:hash(dir + '/before.json'), after:dir + '/after.json', afterSha256:hash(dir + '/after.json') },
  tasks, handoff:handoff.map(p => ({ path:p, tests:suites.get(p).assertionResults.map(c => ({ name:c.fullName, status:c.status })) })) });
console.log(JSON.stringify({ command, tests:raw.numTotalTests, passed:raw.numPassedTests, files:specs.size, report:dir + '/validation.json', sha256:hash(dir + '/validation.json') }));
