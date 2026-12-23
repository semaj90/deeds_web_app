// Run from the repository root. Uses the same read-only snapshot as the Atlas board.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const change = basename(here);
const root = join(here, '../../..');
const snapshot = JSON.parse(execFileSync(process.execPath,
  ['scripts/atlas/build-openspec-workboard-v1.mjs', '--task-snapshot-stdout'],
  { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }));
assert.equal(snapshot.schema, 'atlas.openspec.workboard-task-snapshot.v1');
const tasks = snapshot.tasks.filter(row => row.change === change);
const byKey = new Map(tasks.map(row => [row.taskKey, row]));
const byId = new Map(tasks.map(row => [row.logicalTaskKey?.split(':').at(-1), row]));
assert.equal(tasks.length, 68, 'Review the task inventory if the scope changes');
assert.equal(byId.size, tasks.length);
assert.equal(new Set(tasks.map(row => row.stableKey)).size, tasks.length);
const dependencies = new Map();
for (let n = 1; n <= tasks.length; n++) {
  const id = 'CHAT-' + String(n).padStart(2, '0');
  const row = byId.get(id);
  assert.equal(row?.logicalTaskKey, change + ':' + id, id);
  assert.equal(row.taskIdentity.basis, 'DECLARED_ID', id);
  assert.equal(row.taskIdentity.taskRevision, row.blockHash, id);
  assert.equal(row.claimTruncated, false, id);
  assert.equal(row.program.architecture.programId, 'PREFILL_CONTEXT', id);
  assert.ok(row.program.wave != null, id);
  assert.deepEqual(row.declared?.warnings, [], id);
  assert.ok(Array.isArray(row.dependsOnTaskIds), 'Unresolved or cyclic dependency at ' + id);
  const ids = row.dependsOnTaskIds.map(key => byKey.get(key)?.logicalTaskKey.split(':').at(-1));
  assert.deepEqual(ids.sort(), [...row.declared.dependsOn].sort(), id);
  assert.equal(ids.length === 0, n === 1, 'Unexpected entry point ' + id);
  dependencies.set(id, ids);
}
const seen = new Set();
const visiting = new Set();
function walk(id) {
  assert.ok(!visiting.has(id), 'Cycle at ' + id);
  if (seen.has(id)) return;
  visiting.add(id);
  for (const dep of dependencies.get(id)) walk(dep);
  visiting.delete(id);
  seen.add(id);
}
walk('CHAT-67');
assert.ok(!seen.has('CHAT-68'), 'Optional research must stay independent of release');
assert.equal(seen.size, 67, 'A required task is disconnected from acceptance');
assert.ok(dependencies.get('CHAT-63').includes('CHAT-12'), 'Live proof needs current authority');
walk('CHAT-68');
const read = path => readFileSync(join(here, path), 'utf8');
const sections = [...read('tasks.md').matchAll(/^## ([A-Z])\. /gm)].map(m => m[1]);
const spec = read('specs/contextual-chat-delivery/spec.md');
assert.deepEqual(sections, [...'ABCDEFGHIJKL']);
assert.deepEqual([...spec.matchAll(/^### Requirement: ([A-Z])\. /gm)].map(m => m[1]), sections);
console.log(JSON.stringify({
  change, tasks: tasks.length, open: tasks.filter(row => row.state === 'OPEN').length,
  edges: tasks.reduce((sum, row) => sum + row.dependsOnTaskIds.length, 0),
  requirements: sections.length, scenarios: (spec.match(/^#### Scenario: /gm) ?? []).length,
  eligibleByDependencyOnly: tasks.filter(row => row.state === 'OPEN' &&
    row.dependsOnTaskIds.every(key => byKey.get(key).state === 'DONE')).map(row => row.logicalTaskKey),
  scope: 'Plan structure only. No runtime or scheduler admission.'
}, null, 2));
