import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { analyzeWorkPackageFeasibility, buildProgramWorkPackages, verifyProgramWorkPackagePartitionV1 } from './lib/openspec-program-plan-v1.mjs';

const output = process.argv[2];
if (!/^\.tmp\/review\/[\w.-]+\.json$/.test(output ?? '')) throw Error('SCRATCH_OUTPUT_REQUIRED');
const bytes = execFileSync(process.execPath, ['scripts/atlas/build-openspec-workboard-v1.mjs', '--task-snapshot-stdout'], { maxBuffer: 128 * 1024 * 1024 });
const snapshot = JSON.parse(bytes);
if (snapshot.schema !== 'atlas.openspec.workboard-task-snapshot.v1') throw Error('SNAPSHOT_SCHEMA');
const tasks = snapshot.tasks.filter(t => t.state === 'OPEN');
const keys = new Set(tasks.map(t => t.taskKey));
if (keys.size !== tasks.length) throw Error('DUPLICATE_TASK_KEY');
const snapshotPackageKeys = new Set(tasks.map(t => t.program?.workPackageKey).filter(Boolean));
if (tasks.some(t => t.program?.architecture?.programId && !t.mutationClass)) throw Error('SNAPSHOT_MUTATION_CLASS_MISSING');
const feasibility = analyzeWorkPackageFeasibility(tasks);
if (snapshotPackageKeys.size !== feasibility.currentPackageCount) {
  throw Error(`PACKAGE_FEASIBILITY_COUNT_MISMATCH:${snapshotPackageKeys.size}:${feasibility.currentPackageCount}`);
}
const packages = buildProgramWorkPackages(tasks);
const partition = verifyProgramWorkPackagePartitionV1(tasks, packages);
const assigned = new Set(packages.flatMap(p => p.taskKeys));
const review = tasks.filter(t => !assigned.has(t.taskKey));
const ids = new Set(packages.map(p => p.id));
const unmappedReviewTasks = review.filter(t => !t.program?.architecture?.programId);
if (ids.size !== packages.length || feasibility.currentPackageCount !== packages.length ||
    assigned.size + review.length !== tasks.length ||
    packages.flatMap(p => p.taskKeys).length !== assigned.size ||
    packages.some(p => p.taskKeys.some(k => !keys.has(k))) ||
    review.some(t => t.program?.architecture?.programId)) throw Error('WORKBOARD_PARTITION_MISMATCH');
const targets = tasks.filter(t => /TOP10-0[1-7]/.test(t.text ?? '')).map(t => ({ taskKey: t.taskKey, text: t.text }));
const report = { schema: 'atlas.wave48.workboard-audit.v1', status: 'PASS',
  snapshotSha256: 'sha256:' + createHash('sha256').update(bytes).digest('hex'),
  sourceFileHashes: snapshot.sourceFileHashes, openTasks: tasks.length, packageCount: packages.length,
  snapshotPackageKeyCount: snapshotPackageKeys.size, packageFeasibilityMismatch: false,
  assignedTasks: assigned.size, reviewTasks: review.length, unmappedReviewTasks: unmappedReviewTasks.length,
  reviewTaskMeaning: 'OPEN_TASKS_WITHOUT_A_WORK_PACKAGE_DUE_TO_MISSING_PRIMARY_PROGRAM_MAPPING',
  uniquePackageIds: ids.size,
  partition, feasibility, openTop10Tasks: targets, persistentWrites: false, schedulerSelections: 0 };
writeFileSync(output, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({ output, openTasks: tasks.length, packages: packages.length,
  assigned: assigned.size, review: review.length, unmappedReviewTasks: unmappedReviewTasks.length }));
