import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { analyzeWorkPackageFeasibility, verifyProgramWorkPackagePartitionV1 } from './lib/openspec-program-plan-v1.mjs';

const [input, output] = process.argv.slice(2);
if (!input || !/^\.tmp\/review\/[\w.-]+\.json$/.test(output ?? '')) throw Error('SCRATCH_OUTPUT_REQUIRED');
const bytes = readFileSync(input);
const board = JSON.parse(bytes);
if (board.schema !== 'atlas.openspec.workboard.v1') throw Error('WORKBOARD_SCHEMA_MISMATCH');
const tasks = board.taskInventory.filter(t => t.state === 'OPEN');
const feasibility = analyzeWorkPackageFeasibility(tasks);
const partition = verifyProgramWorkPackagePartitionV1(tasks, board.workPackages);
const keys = new Set(tasks.map(t => t.taskKey));
if (keys.size !== tasks.length) throw Error('DUPLICATE_OPEN_TASK');
const assigned = new Set();
for (const pkg of board.workPackages) for (const key of pkg.taskKeys) {
  if (!keys.has(key) || assigned.has(key)) throw Error('FOREIGN_OR_DUPLICATE_ASSIGNMENT');
  assigned.add(key);
}
const review = tasks.filter(t => !assigned.has(t.taskKey));
if (review.some(t => t.program?.architecture?.programId) ||
    review.length !== feasibility.reviewRequiredTaskCount ||
    feasibility.currentPackageCount !== board.workPackages.length ||
    board.workPackages.some(p => p.schedulerPermission !== 'NOT_SELECTED' || p.dependsOn.length))
  throw Error('WORKBOARD_PARTITION_OR_POLICY_MISMATCH');
const report = { schema: 'atlas.workboard-package-feasibility-audit.v1', status: 'PASS',
  inputSha256: 'sha256:' + createHash('sha256').update(bytes).digest('hex'),
  openTasks: tasks.length, assignedTasks: assigned.size, reviewTasks: review.length,
  packageCount: board.workPackages.length, uniquePackageIds: new Set(board.workPackages.map(p => p.id)).size,
  feasibility, partition, writesPerformed: false, schedulerSelections: 0 };
writeFileSync(output, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({ output, openTasks: tasks.length, assignedTasks: assigned.size,
  reviewTasks: review.length, packageCount: board.workPackages.length }));
