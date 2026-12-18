/** Compare frozen workboards by source and exact task block, without inferring completion. */
export function compareWorkboardScopeV1(before, after, { relocationPaths = {} } = {}) {
  const validate = (board) => {
    if (!board?.sourceFileHashes || !Array.isArray(board.taskInventory)) throw new Error('WORKBOARD_SCOPE_INVALID');
    const keys = new Set();
    for (const task of board.taskInventory) {
      if (!task.source || !task.blockHash || !(task.source in board.sourceFileHashes)) throw new Error('WORKBOARD_TASK_SOURCE_INVALID');
      if (keys.has(task.taskKey)) throw new Error('WORKBOARD_TASK_KEY_DUPLICATE');
      keys.add(task.taskKey);
    }
  };
  validate(before);
  validate(after);
  const a = before.sourceFileHashes, b = after.sourceFileHashes;
  const removed = Object.keys(a).filter((k) => !(k in b)).sort();
  const added = Object.keys(b).filter((k) => !(k in a)).sort();
  const changed = Object.keys(a).filter((k) => k in b && a[k] !== b[k]).sort();
  const countBySource = (board, sources) => {
    const selected = new Set(sources);
    const tasks = board.taskInventory.filter((t) => selected.has(t.source));
    return { total: tasks.length, done: tasks.filter((t) => t.sourceCheckboxState === 'DONE').length };
  };
  const moves = removed.flatMap((oldPath) => {
    const matches = added.filter((newPath) => a[oldPath] === b[newPath]);
    return matches.length === 1 ? [{ from: oldPath, to: matches[0], sha256: a[oldPath] }] : [];
  });
  // Relocations require an explicit path mapping. A matching filename or task
  // count alone cannot establish continuity across source roots.
  const relocationTargets = Object.values(relocationPaths);
  if (new Set(relocationTargets).size !== relocationTargets.length) throw new Error('WORKBOARD_RELOCATION_TARGET_DUPLICATE');
  const relocationReadback = Object.entries(relocationPaths).map(([from, to]) => {
    if (!(from in a) || !(to in b)) throw new Error('WORKBOARD_RELOCATION_SOURCE_MISSING');
    const oldTasks = before.taskInventory.filter(t => t.source === from);
    const newTasks = after.taskInventory.filter(t => t.source === to);
    const byBlock = new Map();
    for (const task of newTasks) {
      const key = JSON.stringify([task.blockHash, task.sourceCheckboxState]);
      byBlock.set(key, (byBlock.get(key) ?? 0) + 1);
    }
    const oldCounts = new Map();
    for (const task of oldTasks) {
      const key = JSON.stringify([task.blockHash, task.sourceCheckboxState]);
      oldCounts.set(key, (oldCounts.get(key) ?? 0) + 1);
    }
    let exact = 0, ambiguous = 0, unresolved = 0;
    for (const task of oldTasks) {
      const key = JSON.stringify([task.blockHash, task.sourceCheckboxState]);
      const matches = byBlock.get(key) ?? 0;
      if (matches === 1 && oldCounts.get(key) === 1) exact++;
      else if (matches > 0) ambiguous++;
      else unresolved++;
    }
    return { from, to, sameFileBytes: a[from] === b[to], oldTasks: oldTasks.length,
      newTasks: newTasks.length, exact, ambiguous, unresolved };
  });
  return {
    schema: 'atlas.workboard-scope-diff.v1',
    before: { files: Object.keys(a).length, tasks: before.taskInventory.length, removedSourceTasks: countBySource(before, removed) },
    after: { files: Object.keys(b).length, tasks: after.taskInventory.length, addedSourceTasks: countBySource(after, added) },
    removed, added, changed, identicalContentRelocations: moves,
    ...(Object.keys(relocationPaths).length ? { relocationReadback } : {}),
    completionInferredFromCountDelta: false,
  };
}
