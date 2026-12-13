import type { OpenSpecWorkboardTaskV1 } from './workboard-contract-v1.js';

export const dailyKanbanColumnsV1 = [
  'BACKLOG', 'READY_FOR_REVIEW', 'SCHEDULER_SELECTED', 'BLOCKED',
  'PROOF_OR_OWNER_REVIEW', 'CHECKED_CLAIM', 'HISTORICAL'
] as const;
export type DailyKanbanColumnV1 = typeof dailyKanbanColumnsV1[number];
export type DailyKanbanInputV1 = Pick<OpenSpecWorkboardTaskV1,
  'stableKey' | 'taskKey' | 'logicalTaskKey' | 'change' | 'source' | 'line' |
  'text' | 'state' | 'executionState' | 'gateState' | 'schedulerPermission' |
  'priority' | 'lane' | 'blockHash' | 'effectiveDependencies' | 'controllerBlockerKey'>;

export function classifyDailyKanbanV1(task: DailyKanbanInputV1): DailyKanbanColumnV1 {
  if (task.gateState === 'SUPERSEDED' || task.gateState === 'DEFERRED') return 'HISTORICAL';
  // Checkbox claims are never inferred to be independently verified.
  if (task.state === 'DONE' || task.gateState === 'COMPLETE') return 'CHECKED_CLAIM';
  if (task.state !== 'OPEN') return 'PROOF_OR_OWNER_REVIEW';
  if (task.gateState === 'PROOF_ONLY' || task.gateState === 'REVIEW_REQUIRED' ||
      task.gateState === 'OWNER_DECISION_REQUIRED' || task.gateState === 'STALE_LEDGER') return 'PROOF_OR_OWNER_REVIEW';
  if (task.gateState?.startsWith('BLOCKED_') || task.gateState?.startsWith('WAITING_') ||
      task.gateState === 'AUTHORIZATION_REQUIRED' || task.executionState === 'WAITING_ON_DEPENDENCY' ||
      task.controllerBlockerKey) return 'BLOCKED';
  if (task.gateState === 'READY') {
    return task.schedulerPermission === 'SELECTED' ? 'SCHEDULER_SELECTED' : 'READY_FOR_REVIEW';
  }
  // Unknown/absent gate evidence is not ready; selected is not running.
  return 'BACKLOG';
}

export function projectDailyKanbanV1(tasks: readonly DailyKanbanInputV1[], options: {
  query?: string; lane?: string; page?: number; perColumn?: number;
} = {}) {
  const query = (options.query ?? '').trim().slice(0, 256);
  const lane = (options.lane ?? '').trim().slice(0, 128);
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  const perColumn = Math.min(50, Math.max(1, Number.isSafeInteger(options.perColumn) ? options.perColumn! : 12));
  const domains = [...new Set(tasks.map(t => t.lane ?? 'UNCLASSIFIED'))].sort();
  const filtered = tasks.filter(t => (!lane || (t.lane ?? 'UNCLASSIFIED') === lane) &&
    terms.every(term => [t.text, t.change, t.source, t.stableKey, t.logicalTaskKey ?? '', t.lane ?? '']
      .join(' ').toLowerCase().includes(term)));
  const groups = dailyKanbanColumnsV1.map(column => ({
    column,
    rows: filtered.filter(t => classifyDailyKanbanV1(t) === column)
      .sort((a, b) => a.priority - b.priority || a.stableKey.localeCompare(b.stableKey)),
  }));
  const pages = Math.max(1, ...groups.map(g => Math.ceil(g.rows.length / perColumn)));
  const page = Math.min(pages, Math.max(1, Number.isSafeInteger(options.page) ? options.page! : 1));
  return {
    schema: 'atlas.daily-kanban-projection.v1' as const,
    total: tasks.length, matched: filtered.length, domains, page, pages, perColumn, query, lane,
    columns: groups.map(g => ({
      column: g.column, count: g.rows.length,
      cards: g.rows.slice((page - 1) * perColumn, page * perColumn).map(t => ({
        stableKey: t.stableKey, taskKey: t.taskKey, logicalTaskKey: t.logicalTaskKey,
        change: t.change, source: t.source, line: t.line, text: t.text,
        priority: t.priority, lane: t.lane ?? 'UNCLASSIFIED',
        gateState: t.gateState ?? 'UNKNOWN', executionState: t.executionState,
        schedulerPermission: t.schedulerPermission ?? 'NOT_SELECTED',
        taskRevision: t.blockHash, dependencies: t.effectiveDependencies ?? null,
        blocker: t.controllerBlockerKey ?? null,
        completionAllowed: false as const
      }))
    })),
    canonicalAuthority: false as const, writesPerformed: false as const,
  };
}
