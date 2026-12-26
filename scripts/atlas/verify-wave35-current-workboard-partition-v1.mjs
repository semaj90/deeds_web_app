import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';

const boardPath = process.argv[2] ?? '.tmp/review/wave35-workboard-current-v1.json';
const programPath = process.argv[3] ?? '.tmp/review/wave35-implementation-program-current-v1.json';
const outputPath = process.argv[4] ?? '.tmp/review/wave35-current-workboard-partition-readback-v1.json';
const read = (path) => readFileSync(path);
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const boardBytes = read(boardPath);
const programBytes = read(programPath);
const board = JSON.parse(boardBytes);
const program = JSON.parse(programBytes);
assert.equal(board.schema, 'atlas.openspec.workboard.v1');
assert.equal(program.schema, 'atlas.openspec-achievable-implementation-program.v1');

let checkboxRows = 0;
let topLevelCliRows = 0;
let indentedRows = 0;
let plusBulletRows = 0;
let inProgressRows = 0;
const fileLines = new Map();
for (const [source, expectedRevision] of Object.entries(board.sourceFileHashes)) {
  const bytes = read(source);
  assert.equal('sha256:' + sha(bytes), expectedRevision, 'SOURCE_REVISION:' + source);
  const content = bytes.toString('utf8');
  const lines = content.split(/\r?\n/);
  fileLines.set(source, lines);
  for (const line of lines) {
    const match = /^(\s*)([-*+])\s*\[([ xX~])\]\s+(.*)$/.exec(line);
    if (!match) continue;
    checkboxRows++;
    if (match[1].length) indentedRows++;
    if (match[2] === '+') plusBulletRows++;
    if (match[3] === '~') inProgressRows++;
    if (/^[-*]\s+\[[\sx]\]/i.test(line)) topLevelCliRows++;
  }
}
assert.equal(checkboxRows, board.taskInventory.length, 'WORKBOARD_SOURCE_COVERAGE');
const sourceByLine = new Map();
for (const task of board.taskInventory) {
  const key = task.source + ':' + task.line;
  assert(!sourceByLine.has(key), 'DUPLICATE_SOURCE_LINE:' + key);
  sourceByLine.set(key, task);
  const sourceText = fileLines.get(task.source)?.[task.line - 1] ?? '';
  assert(/^(\s*[-*+]\s*\[[ xX~]\]\s+)/.test(sourceText), 'SOURCE_CHECKBOX_MISSING:' + key);
}
const openTasks = program.tasks.filter((task) => task.state === 'OPEN');
const openByKey = new Map(openTasks.map((task) => [task.taskKey, task]));
assert.equal(openByKey.size, openTasks.length, 'DUPLICATE_OPEN_TASK_KEY');
const packages = program.workPackages;
const packageIds = packages.map((item) => item.id);
assert.equal(new Set(packageIds).size, packages.length, 'DUPLICATE_PACKAGE_ID');
const assignments = [];
for (const item of packages) {
  assert.equal(item.taskCount, item.taskKeys.length, 'PACKAGE_COUNT:' + item.id);
  for (const key of item.taskKeys) {
    assert(openByKey.has(key), 'FOREIGN_PACKAGE_TASK:' + key);
    assignments.push(key);
  }
}
for (const key of program.reviewQueue.taskKeys) {
  assert(openByKey.has(key), 'FOREIGN_REVIEW_TASK:' + key);
  assignments.push(key);
}
assert.equal(new Set(assignments).size, assignments.length, 'DUPLICATE_ASSIGNMENT');
const assignmentSet = new Set(assignments);
const missing = openTasks.filter((task) => !assignmentSet.has(task.taskKey)).map((task) => task.taskKey);
assert.equal(missing.length, 0, 'OPEN_TASKS_UNASSIGNED');
assert.equal(program.summary.packageFeasibility.currentPackageCount, packages.length,
  'PACKAGE_FEASIBILITY_COUNT_MISMATCH');

const output = {
  schema: 'atlas.wave35.current-workboard-partition-readback.v1',
  boardSha256: sha(boardBytes),
  programSha256: sha(programBytes),
  boardRows: board.taskInventory.length,
  openRows: openTasks.length,
  sourceFilesVerified: Object.keys(board.sourceFileHashes).length,
  sourceCheckboxesMatched: checkboxRows,
  openspecCliTopLevelTaskRows: topLevelCliRows,
  nestedCheckboxRows: indentedRows,
  plusBulletRows,
  inProgressCheckboxRows: inProgressRows,
  workPackages: packages.length,
  reviewQueueRows: program.reviewQueue.taskKeys.length,
  packageFeasibilityCount: program.summary.packageFeasibility.currentPackageCount,
  assignedExactlyOnce: assignments.length,
  duplicates: 0,
  missing: 0,
  foreign: 0,
  canonicalAuthority: false,
  schedulerPermission: 'NOT_SELECTED',
  productionAdmission: false,
};
writeFileSync(outputPath, JSON.stringify(output, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify(output));
