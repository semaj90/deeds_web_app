import { isDeepStrictEqual } from 'node:util';

/**
 * Rows to copy from the workboard into kanban_tasks.params. A task that declares no parameters is left out, so
 * stored values are never cleared by silence. A task with an invalid, repeated or malformed entry is rejected
 * whole, not stored in part. The same task id declared twice with different values is refused.
 * There is no syntax for "clear the stored parameters".
 */
export function declaredParamRows(taskInventory) {
  const seen = new Map();
  const conflicts = new Set();
  const invalid = new Map();
  for (const t of taskInventory) {
    const params = t.declared?.params;
    const bad = (t.declared?.warnings ?? []).filter((w) => /^(PARAM_|MALFORMED:\s*p\.)/.test(w));
    if (t.stableKey && bad.length) invalid.set(t.stableKey, bad);
    if (!t.stableKey || bad.length || !params || !Object.keys(params).length) continue;
    const prior = seen.get(t.stableKey);
    if (prior && !isDeepStrictEqual(prior, params)) conflicts.add(t.stableKey);
    seen.set(t.stableKey, params);
  }
  if (conflicts.size) throw new Error(`KANBAN_PARAMS_CONFLICTING_DECLARATIONS:${[...conflicts].sort().join(',')}`);
  return {
    rows: [...seen].filter(([task_id]) => !invalid.has(task_id)).map(([task_id, params]) => ({ task_id, params })),
    invalid: [...invalid].map(([task_id, warnings]) => ({ task_id, warnings })),
  };
}
