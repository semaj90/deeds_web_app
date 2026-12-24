import assert from 'node:assert/strict';
import test from 'node:test';
import { buildSheets, namedFiles, outline, parseTasks } from './build-task-cheat-sheet-v1.mjs';

const md = [
  '- [x] **AB-01** build the vector index',
  '- [ ] **AB-02** query the vector index for cosine parity. Depends on AB-01 and ZZ-09.',
  '- [ ] **AB-03** measure cosine parity of the vector index',
].join('\n');

test('open tasks get dependencies with their state, and similar tasks', () => {
  const sheets = buildSheets(parseTasks(md), new Map(), new Map([[3, ['parent#1']]]));
  assert.deepEqual(sheets.map((s) => s.id), ['AB-02', 'AB-03']);
  assert.deepEqual(sheets[0].dependsOn, [{ id: 'AB-01', open: false }, { id: 'ZZ-09', open: null }]);
  assert.equal(sheets[0].similar[0].id, 'AB-03');
  assert.deepEqual(sheets[1].kanbanParents, ['parent#1']);
  assert.equal(sheets[0].summary, null);
});

test('a stored summary is used only for the exact current task text', () => {
  const [, task] = parseTasks(md);
  const stored = new Map([[task.taskHash, { summary_text: 'S', keywords: ['cosine parity'] }]]);
  assert.equal(buildSheets(parseTasks(md), stored, new Map())[0].summary, 'S');
  assert.equal(buildSheets(parseTasks(md.replace('cosine parity.', 'dot parity.')), stored, new Map())[0].summary, null);
});

test('hash and encoding names are not dependencies, and letter-suffixed IDs are', () => {
  const [task] = parseTasks('- [ ] **LOG07-C** project vectors. Depends on LOG07-B; requires SHA-256 and UTF-8 input');
  assert.equal(task.id, 'LOG07-C');
  assert.deepEqual(task.dependsOn, ['LOG07-B']);
});

test('a lone letter names a sibling task', () => {
  const [task] = parseTasks('- [ ] LOG07-E re-run the smoke. Depends on C and D.');
  assert.deepEqual(task.dependsOn, ['LOG07-C', 'LOG07-D']);
});

test('named files resolve only when one repository file matches', () => {
  const tracked = ['a/lib/x.ts', 'b/lib/x.ts', 'a/y.mjs'];
  assert.deepEqual(namedFiles('edit `lib/x.ts`, `a/y.mjs:12` and `missing.ts`', tracked), ['a/y.mjs']);
});

test('an outline keeps heads and line ranges and drops bodies', () => {
  const rows = outline("import a from 'a';\nexport function f(x: number): number {\n  return x;\n}\nclass C {\n  m() { return 1; }\n}", 'z.ts');
  assert.deepEqual(rows, ['export function f(x: number): number // 2-4', 'class C // 5-7', '  m() // 6-6']);
});
