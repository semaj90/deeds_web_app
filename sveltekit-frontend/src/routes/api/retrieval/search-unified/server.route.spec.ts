import { beforeEach, describe, expect, it, vi } from 'vitest';

const { runWorkflowMock } = vi.hoisted(() => ({
  runWorkflowMock: vi.fn(async () => ({ packets: [], workflowState: 'COMPLETE' })),
}));

vi.mock('$lib/server/retrieval/semantic-search-workflow.js', () => ({
  SemanticSearchWorkflowRequestSchema: {
    parse: (value: unknown) => value,
  },
  runSemanticSearchWorkflow: runWorkflowMock,
}));

import { POST } from './+server.js';

describe('POST /api/retrieval/search-unified', () => {
  beforeEach(() => runWorkflowMock.mockClear());

  it('passes the server request signal into the workflow runtime options', async () => {
    const controller = new AbortController();
    const request = new Request('http://localhost/api/retrieval/search-unified', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'bounded retrieval' }),
      signal: controller.signal,
    });

    const response = await POST({
      request,
      locals: { user: { id: 'actor-fixture' } },
    } as Parameters<typeof POST>[0]);

    expect(response.status).toBe(200);
    expect(runWorkflowMock).toHaveBeenCalledWith(expect.any(Object), {
      userId: 'actor-fixture',
      caseId: null,
      signal: request.signal,
    });
  });

  it('does not promote a client-supplied task ID into trusted workflow context', async () => {
    const request = new Request('http://localhost/api/retrieval/search-unified', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'bounded retrieval', taskId: 'attacker-controlled-task' }),
    });

    const response = await POST({
      request,
      locals: { user: { id: 'actor-fixture' } },
    } as Parameters<typeof POST>[0]);

    expect(response.status).toBe(200);
    const [, runtimeOptions] = runWorkflowMock.mock.calls[0] ?? [];
    expect(runtimeOptions).not.toHaveProperty('taskId');
  });

  it('fails closed on an EG2 request without server-owned task and grant context', async () => {
    const request = new Request('http://localhost/api/retrieval/search-unified', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'EG2 retrieval', representationId: 'embeddinggemma2-trt-rtx-code-retrieval-doc-v1' }),
    });

    const response = await POST({
      request,
      locals: { user: { id: 'actor-fixture' } },
    } as Parameters<typeof POST>[0]);

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: 'EG2_RETRIEVAL_AUTHORITY_CONTEXT_REQUIRED' });
    expect(runWorkflowMock).not.toHaveBeenCalled();
  });

  it('forwards an EG2 request only with matching server-owned scope and actor grant', async () => {
    const representationId = 'embeddinggemma2-trt-rtx-code-retrieval-doc-v1';
    const actorGrant = {
      status: 'AUTHORIZED', actorId: 'actor-fixture', workspaceId: 'workspace-1',
      workspaceRevision: 'sha256:workspace', allowedSourceRefs: ['src/example.ts'], authorityRef: 'grant-receipt',
    };
    const retrievalScope = {
      workspaceId: 'workspace-1', workspaceRevision: 'sha256:workspace', sourceRevision: 'sha256:source',
      representationId, representationRevision: 1, embeddingModelId: 'embeddinggemma2', embeddingModelRevision: 'recipe-v1',
    };
    const request = new Request('http://localhost/api/retrieval/search-unified', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'EG2 retrieval', representationId, taskId: 'untrusted-body-task' }),
    });

    const response = await POST({
      request,
      locals: {
        user: { id: 'actor-fixture' },
        eg2RetrievalContext: { taskId: 'server-task-1', retrievalScope, actorGrant },
      },
    } as Parameters<typeof POST>[0]);

    expect(response.status).toBe(200);
    const [workflowRequest, runtimeOptions] = runWorkflowMock.mock.calls[0] ?? [];
    expect(workflowRequest).toMatchObject({ representationId });
    expect(runtimeOptions).toMatchObject({
      userId: 'actor-fixture', taskId: 'server-task-1', retrievalScope, actorGrant, requireActorGrant: true,
    });
    expect(runtimeOptions).not.toMatchObject({ taskId: 'untrusted-body-task' });
  });
});
