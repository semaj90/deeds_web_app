/** Compare frozen workboards by source and exact task block, without inferring completion. */
export function compareWorkboardScopeV1(before, after) {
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
  return {
    schema: 'atlas.workboard-scope-diff.v1',
    before: { files: Object.keys(a).length, tasks: before.taskInventory.length, removedSourceTasks: countBySource(before, removed) },
    after: { files: Object.keys(b).length, tasks: after.taskInventory.length, addedSourceTasks: countBySource(after, added) },
    removed, added, changed, identicalContentRelocations: moves,
    completionInferredFromCountDelta: false,
  };
}
