import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { buildProgramWorkPackages, analyzeWorkPackageFeasibility, verifyProgramWorkPackagePartitionV1 } from './lib/openspec-program-plan-v1.mjs';
const raw = readFileSync('.tmp/review/wave35-current-program-v2.json');
const board = JSON.parse(raw), tasks = board.tasks.filter(t => t.state === 'OPEN');
const taskIds = new Set(tasks.map(t => t.taskKey));
const assigned = [...board.workPackages.flatMap(p => p.taskKeys), ...board.reviewQueue.taskKeys];
const assignedIds = new Set(assigned), packageIds = new Set(board.workPackages.map(p => p.id));
const feasibility = analyzeWorkPackageFeasibility(tasks);
const rebuilt = buildProgramWorkPackages(tasks.map(t => ({...t, program: t.program && {...t.program}})));
const partition = verifyProgramWorkPackagePartitionV1(tasks, board.workPackages, feasibility.currentChunkSize);
const missing = tasks.filter(t => !assignedIds.has(t.taskKey)).length;
const foreign = assigned.filter(id => !taskIds.has(id)).length;
if (taskIds.size !== tasks.length || packageIds.size !== board.workPackages.length || assignedIds.size !== assigned.length ||
    missing || foreign || rebuilt.length !== feasibility.currentPackageCount || rebuilt.length !== board.workPackages.length)
  throw Error('PACKAGE_FEASIBILITY_COUNT_MISMATCH_OR_PARTITION_INVALID');
const receipt = {schema:'atlas.wave35.workboard-partition.v1', boardSha256:createHash('sha256').update(raw).digest('hex'),
  openTasks:tasks.length, packages:board.workPackages.length, rebuiltPackages:rebuilt.length,
  feasiblePackages:feasibility.currentPackageCount, reviewTasks:board.reviewQueue.taskKeys.length,
  duplicateAssignments:assigned.length-assignedIds.size, missing, foreign, partition,
  historicalMismatchReproduced:false, schedulerPermission:'NOT_SELECTED', productionAdmission:false};
writeFileSync('.tmp/review/wave35-workboard-partition-readback-v1.json', JSON.stringify(receipt,null,2)+'\n');
console.log(JSON.stringify(receipt));
