import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { compareWorkboardScopeV1 } from './lib/workboard-scope-diff-v1.mjs';

const [beforePath, afterPath, output] = process.argv.slice(2);
if (!beforePath || !afterPath || !output) throw new Error('BEFORE_AFTER_SCRATCH_OUTPUT_REQUIRED');
const read = path => { const bytes = fs.readFileSync(path); return { board: JSON.parse(bytes),
  sha256: createHash('sha256').update(bytes).digest('hex') }; };
const a = read(beforePath), b = read(afterPath);
const diff = compareWorkboardScopeV1(a.board, b.board);
const group = (board, paths) => {
  const selected = new Set(paths), tasks = board.taskInventory.filter(t => selected.has(t.source));
  return { total: tasks.length, done: tasks.filter(t => t.sourceCheckboxState === 'DONE').length };
};
const commonBefore = a.board.taskInventory.filter(t => !diff.removed.includes(t.source));
const commonAfter = b.board.taskInventory.filter(t => !diff.added.includes(t.source));
const report = { schema: 'atlas.workboard-scope-delta-audit.v1', beforePath, afterPath,
  beforeSha256: a.sha256, afterSha256: b.sha256, before: diff.before, after: diff.after,
  removedSources: diff.removed, addedSources: diff.added, changedSources: diff.changed,
  removedTasks: group(a.board, diff.removed), addedTasks: group(b.board, diff.added),
  sharedSourceTaskDelta: commonAfter.length - commonBefore.length,
  identicalContentRelocations: diff.identicalContentRelocations,
  completionInferred: false, canonicalAuthority: false };
fs.writeFileSync(output, JSON.stringify(report, null, 2) + '\n', { flag: 'w' });
console.log(JSON.stringify({ before: report.before, after: report.after, removedTasks: report.removedTasks,
  addedTasks: report.addedTasks, sharedSourceTaskDelta: report.sharedSourceTaskDelta,
  removedFiles: diff.removed.length, addedFiles: diff.added.length, changedFiles: diff.changed.length,
  completionInferred: false }));
