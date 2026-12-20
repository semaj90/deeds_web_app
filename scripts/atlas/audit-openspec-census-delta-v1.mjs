import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const [baselinePath, currentPath, outputPath] = process.argv.slice(2);
if (!baselinePath || !currentPath || !outputPath) throw new Error('BASELINE_CURRENT_OUTPUT_REQUIRED');
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
function load(path) {
  const bytes = readFileSync(path);
  const board = JSON.parse(bytes);
  if (board.schema !== 'atlas.openspec.workboard.v1' || !Array.isArray(board.taskInventory)
    || !board.sourceFileHashes) throw new Error('INVALID_WORKBOARD');
  const keys = new Map();
  const roots = {};
  for (const task of board.taskInventory) {
    if (!task.taskKey || keys.has(task.taskKey)) throw new Error('DUPLICATE_OR_MISSING_TASK_KEY');
    if (!Object.hasOwn(board.sourceFileHashes, task.source)) throw new Error('UNBOUND_TASK_SOURCE');
    keys.set(task.taskKey, task);
    const root = task.source.split('/').slice(0, -2).join('/');
    roots[root] = (roots[root] ?? 0) + 1;
  }
  return { board, keys, roots, sha256: hash(bytes) };
}
const baseline = load(baselinePath);
const current = load(currentPath);
const files = { added: [], removed: [], changed: [], unchanged: [] };
const a = baseline.board.sourceFileHashes;
const b = current.board.sourceFileHashes;
for (const path of [...new Set([...Object.keys(a), ...Object.keys(b)])].sort()) {
  files[!Object.hasOwn(a, path) ? 'added' : !Object.hasOwn(b, path) ? 'removed'
    : a[path] === b[path] ? 'unchanged' : 'changed'].push(path);
}
const taskCounts = { added: 0, removed: 0, unchanged: 0, changed: 0, statusChanged: 0 };
const addedByHash = new Map();
for (const path of files.added) {
  const matches = addedByHash.get(b[path]) ?? [];
  matches.push(path);
  addedByHash.set(b[path], matches);
}
const identicalFileRelocations = files.removed.flatMap(path =>
  (addedByHash.get(a[path]) ?? []).map(currentPath => ({ previousPath: path, currentPath, sourceHash: a[path] })));
for (const [key, task] of current.keys) {
  const prior = baseline.keys.get(key);
  if (!prior) taskCounts.added++;
  else {
    if (prior.state !== task.state) taskCounts.statusChanged++;
    if (prior.blockHash !== task.blockHash || prior.source !== task.source) taskCounts.changed++;
    else taskCounts.unchanged++;
  }
}
for (const key of baseline.keys.keys()) if (!current.keys.has(key)) taskCounts.removed++;
// Relocation is evidence only. Never rewrite task identities from a matching title.
const relocatedTasks = [];
for (const relocation of identicalFileRelocations) {
  if (identicalFileRelocations.filter(r => r.previousPath === relocation.previousPath).length !== 1
    || identicalFileRelocations.filter(r => r.currentPath === relocation.currentPath).length !== 1) continue;
  const currentByLine = new Map([...current.keys.values()]
    .filter(t => t.source === relocation.currentPath).map(t => [t.line, t]));
  for (const prior of baseline.keys.values()) {
    if (prior.source !== relocation.previousPath) continue;
    const next = currentByLine.get(prior.line);
    if (next && prior.blockHash && prior.blockHash === next.blockHash)
      relocatedTasks.push({ previousTaskKey: prior.taskKey, currentTaskKey: next.taskKey,
        previousSource: prior.source, currentSource: next.source, line: prior.line, blockHash: prior.blockHash });
  }
}
const report = {
  schema: 'atlas.openspec-census-delta.v1', authority: 'AUDIT_ONLY',
  baseline: { path: baselinePath, sha256: baseline.sha256, tasks: baseline.keys.size, roots: baseline.roots },
  current: { path: currentPath, sha256: current.sha256, tasks: current.keys.size, roots: current.roots },
  taskCounts, files, identicalFileRelocations, relocatedTasks, limitations: ['Task keys may change when ownership or identity changes.',
    'Removed records do not establish completion. Review source-root scope and source hashes.'],
};
writeFileSync(outputPath, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({ baselineTasks: baseline.keys.size, currentTasks: current.keys.size, exactRelocatedTasks: relocatedTasks.length,
  taskCounts, fileCounts: Object.fromEntries(Object.entries(files).map(([k, v]) => [k, v.length])) }));
