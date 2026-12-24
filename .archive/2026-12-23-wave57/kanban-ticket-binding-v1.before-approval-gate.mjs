/**
 * Binds tickets whose title-hash id vanished (the task title was edited) to the current task, using
 * TaskIdentityV1's logicalTaskKey (change + declared id). A ticket keeps no title, so its logical key comes
 * from an alias: the ticket_created event, or the reconciliation report that recovered the old title.
 */
import { WFU_ID } from './wfu-metadata.mjs';

// Numeric ids (`0.2`) are list positions and get renumbered, so they never bind on their own.
const STABLE_DECLARED_ID = /^[A-Z][A-Z0-9]*(-[A-Z0-9]+)+[a-z]?$/;

export function aliasesFromReconciliation(report) {
  const aliases = [];
  for (const row of report?.orphans?.rows ?? []) {
    if (row.reason !== 'RETITLED_SAME_DECLARED_ID') continue;
    const id = WFU_ID.exec(row.oldTitle ?? '')?.[1];
    if (id) aliases.push({ taskId: row.taskId, logicalTaskKey: `${row.change}:${id}` });
  }
  return aliases;
}

/**
 * @returns {{ bound: {taskId, logicalTaskKey, currentTaskId, state}[], skipped: {taskId, reason}[] }}
 * Only ids absent from the inventory are considered; anything uncertain is skipped with a reason.
 */
export function bindRetitledTickets(aliases, taskInventory) {
  const currentIds = new Set(taskInventory.map((t) => t.stableKey));
  const byLogicalKey = new Map();
  for (const t of taskInventory) {
    if (t.taskIdentity?.basis !== 'DECLARED_ID') continue;
    byLogicalKey.set(t.logicalTaskKey, byLogicalKey.has(t.logicalTaskKey) ? null : t);
  }
  const keysByTicket = new Map();
  for (const { taskId, logicalTaskKey } of aliases) {
    (keysByTicket.get(taskId) ?? keysByTicket.set(taskId, new Set()).get(taskId)).add(logicalTaskKey);
  }
  const bound = [];
  const skipped = [];
  for (const [taskId, keys] of keysByTicket) {
    if (currentIds.has(taskId)) continue;
    if (keys.size !== 1) { skipped.push({ taskId, reason: 'ALIASES_DISAGREE' }); continue; }
    const [logicalTaskKey] = keys;
    if (!STABLE_DECLARED_ID.test(logicalTaskKey.slice(logicalTaskKey.lastIndexOf(':') + 1))) { skipped.push({ taskId, reason: 'DECLARED_ID_IS_POSITIONAL' }); continue; }
    const task = byLogicalKey.get(logicalTaskKey);
    if (!task) { skipped.push({ taskId, reason: 'NO_UNIQUE_CURRENT_TASK' }); continue; }
    bound.push({ taskId, logicalTaskKey, currentTaskId: task.stableKey, state: task.sourceCheckboxState });
  }
  return { bound, skipped };
}
