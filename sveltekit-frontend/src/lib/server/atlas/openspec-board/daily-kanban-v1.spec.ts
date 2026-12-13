import { describe, expect, it } from 'vitest';
import { classifyDailyKanbanV1, projectDailyKanbanV1, type DailyKanbanInputV1 } from './daily-kanban-v1.js';

const row = (override: Partial<DailyKanbanInputV1> = {}): DailyKanbanInputV1 => ({
  stableKey: 'a', taskKey: 'task-a', logicalTaskKey: null, change: 'graphify',
  source: 'openspec/changes/graphify/tasks.md', line: 1, text: 'Build GPU incidence',
  state: 'OPEN', executionState: 'ACTIONABLE', gateState: 'READY',
  schedulerPermission: 'NOT_SELECTED', priority: 10, lane: 'GRAPH',
  blockHash: 'sha256:fixture', ...override
});

describe('daily Kanban read-only projection', () => {
  it('does not treat checkbox claims or selected tasks as accepted or running', () => {
    expect(classifyDailyKanbanV1(row({state:'DONE', gateState:'COMPLETE'}))).toBe('CHECKED_CLAIM');
    expect(classifyDailyKanbanV1(row({schedulerPermission:'SELECTED'}))).toBe('SCHEDULER_SELECTED');
    const result = projectDailyKanbanV1([row({state:'DONE'})]);
    expect(result.columns.flatMap(c => c.cards)[0].completionAllowed).toBe(false);
    expect(result.canonicalAuthority).toBe(false);
    expect(result.writesPerformed).toBe(false);
  });
  it('prioritizes blocked/review states and does not promote absent gate evidence', () => {
    expect(classifyDailyKanbanV1(row({gateState:'BLOCKED_BY_LINEAGE', schedulerPermission:'SELECTED'}))).toBe('BLOCKED');
    expect(classifyDailyKanbanV1(row({gateState:'REVIEW_REQUIRED'}))).toBe('PROOF_OR_OWNER_REVIEW');
    expect(classifyDailyKanbanV1(row({gateState:undefined, schedulerPermission:'SELECTED'}))).toBe('BACKLOG');
    expect(classifyDailyKanbanV1(row({gateState:'SUPERSEDED'}))).toBe('HISTORICAL');
  });
  it('reconciles all tasks, filters without inventing BM25 scores, and bounds each page', () => {
    const rows = [row(), row({stableKey:'b',priority:20}),row({stableKey:'c',text:'Inspect columns',lane:'DB',gateState:'AUTHORIZATION_REQUIRED'})];
    const result = projectDailyKanbanV1(rows, {perColumn:1,page:2});
    expect(result.columns.reduce((n,c)=>n+c.count,0)).toBe(3);
    expect(result.columns.flatMap(c=>c.cards).map(c=>c.stableKey)).toEqual(['b']);
    const filtered = projectDailyKanbanV1(rows,{query:'GPU incidence',lane:'GRAPH'});
    expect(filtered.matched).toBe(2);
    expect(filtered.columns.find(c=>c.column==='READY_FOR_REVIEW')?.cards.map(c=>c.stableKey)).toEqual(['a','b']);
  });
});
