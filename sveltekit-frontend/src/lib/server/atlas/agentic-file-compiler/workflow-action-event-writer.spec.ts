import { describe, expect, it, vi } from 'vitest';
import { sha256Stable, WorkflowActionEventSchema, type WorkflowActionEventV1 } from './contracts.js';

const { write } = vi.hoisted(() => ({ write: vi.fn() }));
vi.mock('$lib/server/agent/action-writer.js', () => ({ writeCanonicalWorkflowActionAtomically: write }));
import { persistWorkflowActionEventV1 } from './workflow-action-event-writer.js';

describe('task-bound workflow persistence seam', () => {
  it('requires current server task binding before calling the existing writer', async () => {
    const body = { schema: 'atlas.workflow-action.v1', workflowId: 'wf', workflowRevision: 1,
      runId: '00000000-0000-4000-8000-000000000001', actionId: '00000000-0000-4000-8000-000000000002',
      sequence: 1, dagNodeId: 'node', attempt: 1, lane: 'tool', kind: 'started',
      revisions: { workspace: 'workspace:r1' }, producerRevision: 'producer:r1', emittedAt: '2026-12-20T00:00:00Z' };
    const parsed = WorkflowActionEventSchema.parse({ ...body, checksum: 'pending' });
    const { checksum: _checksum, ...normalized } = parsed;
    const event = { ...normalized, checksum: sha256Stable(normalized) } as WorkflowActionEventV1;
    const taskBinding = { taskKey: 'task:1', taskRevision: 'task:r1', workPackageId: 'pkg:1', programRevision: 'program:r1' };
    const context = { tenantId: 'tenant', initiatedBy: 'actor', permissionScope: [], taskBinding };
    await expect(persistWorkflowActionEventV1(event, context)).rejects.toThrow('AUTHORITY_REQUIRED');
    await expect(persistWorkflowActionEventV1(event, { ...context, resolveTaskBinding: async () => ({ ...taskBinding, taskRevision: 'old' }) }))
      .rejects.toThrow('BINDING_STALE');
    expect(write).not.toHaveBeenCalled();
    await persistWorkflowActionEventV1(event, { ...context, resolveTaskBinding: async () => taskBinding });
    expect(write).toHaveBeenCalledOnce();
  });
});
