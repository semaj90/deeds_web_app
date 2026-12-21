// Navigation only. A checkbox or matching task code does not prove execution.
export function crosswalkGoalGatesV1(board, program, codes) {
  if (board?.schema !== 'atlas.openspec.workboard.v1' || !Array.isArray(board.taskInventory)
    || program?.schema !== 'atlas.openspec-achievable-implementation-program.v1' || !Array.isArray(program.workPackages))
    throw Error('GOAL_CROSSWALK_INPUT_INVALID');
  const packages = new Map();
  for (const pkg of program.workPackages) {
    for (const key of pkg.taskKeys) {
      const list = packages.get(key) ?? [];
      list.push(pkg.id); packages.set(key, list);
    }
  }
  return codes.map(code => {
    const matchesCode = text => {
      const normalized = text.replace(/^\*+/, '').toUpperCase();
      const prefix = code.toUpperCase();
      const next = normalized.slice(prefix.length, prefix.length + 1);
      return normalized.startsWith(prefix) && (!next || /[\s—:.(\*]/.test(next));
    };
    const matches = board.taskInventory.filter(t => typeof t.text === 'string' && matchesCode(t.text))
      .map(t => {
        const ids = packages.get(t.taskKey) ?? [];
        if (ids.length > 1) throw Error('GOAL_CROSSWALK_DUPLICATE_PACKAGE');
        return { taskKey: t.taskKey, declaredTaskId: t.taskId ?? null, taskRevision: t.blockHash,
          source: t.source, line: t.line, state: t.state, gateState: t.gateState ?? null,
          packageId: ids[0] ?? null, executionProven: false };
      });
    return { code, matches, disposition: matches.length ? 'SOURCE_NAVIGATION_ONLY' : 'NO_EXACT_CODE_MATCH' };
  });
}
