import { describe, expect, it, vi } from 'vitest';
import { createGoRetrievalRetriever, type GoRetrievalRequestContext } from './go-retrieval-retriever.js';

const context: GoRetrievalRequestContext = {
  requestId: 'request-1',
  taskId: 'task-1',
  runId: 'run-1',
  workspaceId: 'workspace-1',
  workspaceRevision: 'sha256:workspace-revision',
  sourceRevision: 'sha256:source-revision',
  representationId: 'semantic_768',
  representationRevision: 2,
  embeddingModelId: 'embeddinggemma2-fixture',
  embeddingModelRevision: `sha256:${'a'.repeat(64)}`,
  allowedSourceRefs: ['src/a.ts'],
};

function response(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

const makeRetriever = (
  options: NonNullable<Parameters<typeof createGoRetrievalRetriever>[0]> = {},
) => createGoRetrievalRetriever({ serviceAuthToken: 'fixture-service-token', ...options });

describe('Go Retrieval retriever request and outcome contract', () => {
  it('reports disabled without calling the service', async () => {
    const fetchImpl = vi.fn();
    const adapter = makeRetriever({ enabled: false, fetchImpl });
    const result = await adapter.retrieve({ query: 'needle', limit: 5, context });
    expect(result.status).toBe('DISABLED');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('blocks incomplete identity before the HTTP call', async () => {
    const fetchImpl = vi.fn();
    const adapter = makeRetriever({ enabled: true, httpUrl: 'http://127.0.0.1:8100', fetchImpl });
    const result = await adapter.retrieve({ query: 'needle', limit: 5 });
    expect(result.status).toBe('AUTHORIZATION_BLOCKED');
    expect(result.errorCode).toBe('GO_RETRIEVAL_REVISION_CONTEXT_INCOMPLETE');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('fails closed when the internal service credential is missing', async () => {
    const fetchImpl = vi.fn();
    const adapter = makeRetriever({
      enabled: true,
      httpUrl: 'http://127.0.0.1:8100',
      serviceAuthToken: '',
      fetchImpl,
    });
    const result = await adapter.retrieve({ query: 'needle', limit: 5, context });
    expect(result).toMatchObject({
      status: 'AUTHORIZATION_BLOCKED',
      errorCode: 'GO_RETRIEVAL_SERVICE_AUTH_NOT_CONFIGURED',
      hits: [],
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('uses the configured HTTP endpoint and forwards trusted task and revision context', async () => {
    const fetchImpl = vi.fn(async () => response({
      chunks: [],
      representation_used: context.representationId,
      representation_revision: context.representationRevision,
      embedding_model_id: context.embeddingModelId,
      embedding_model_revision: context.embeddingModelRevision,
      request_id: context.requestId,
      task_id: context.taskId,
    }));
    const adapter = makeRetriever({ enabled: true, httpUrl: 'http://retrieval.test:8100/', fetchImpl });
    const result = await adapter.retrieve({ query: 'needle', limit: 5, context });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl.mock.calls[0]?.[0]).toBe('http://retrieval.test:8100/search/codebase');
    expect(fetchImpl.mock.calls[0]?.[1]?.headers).toMatchObject({ authorization: 'Bearer fixture-service-token' });
    const request = JSON.parse(String(fetchImpl.mock.calls[0]?.[1]?.body));
    expect(request.task_id).toBe(context.taskId);
    expect(request.request_id).toBe(context.requestId);
    expect(request.representation_id).toBe(context.representationId);
    expect(request.embedding_model_id).toBe(context.embeddingModelId);
    expect(request.embedding_model_revision).toBe(context.embeddingModelRevision);
    expect(request.atlas_context.workspace_revision).toBe(context.workspaceRevision);
    expect(request.atlas_context.source_revision).toBe(context.sourceRevision);
    expect(request.source_refs).toEqual(['src/a.ts']);
    expect(result.status).toBe('ZERO_HITS');
  });

  it('forwards exact mixed source revisions and rejects a hit bound to the wrong file revision', async () => {
    const sourceRevisionByRef = {
      'src/a.ts': `sha256:${'1'.repeat(64)}`,
      'src/b.ts': `sha256:${'2'.repeat(64)}`,
    };
    const multi = {
      ...context,
      sourceRevision: undefined,
      sourceRevisionByRef,
      allowedSourceRefs: Object.keys(sourceRevisionByRef),
    };
    const fetchImpl = vi.fn(async () => response({
      chunks: [{
        packet_key: 'packet-b', source_ref: 'src/b.ts', content_hash: 'sha256:content', score: 0.8,
        workspace_revision: context.workspaceRevision, source_revision: sourceRevisionByRef['src/a.ts'],
        representation_id: context.representationId, representation_revision: context.representationRevision,
      }],
      representation_used: context.representationId,
      representation_revision: context.representationRevision,
      embedding_model_id: context.embeddingModelId,
      embedding_model_revision: context.embeddingModelRevision,
      request_id: context.requestId,
      task_id: context.taskId,
    }));
    const adapter = makeRetriever({ enabled: true, httpUrl: 'http://retrieval.test:8100', fetchImpl });
    const result = await adapter.retrieve({ query: 'needle', limit: 5, context: multi });
    const request = JSON.parse(String(fetchImpl.mock.calls[0]?.[1]?.body));
    expect(request.source_revision_by_ref).toEqual(sourceRevisionByRef);
    expect(request.atlas_context.source_revision).toBe('');
    expect(result).toMatchObject({ status: 'REPRESENTATION_MISMATCH', errorCode: 'GO_RETRIEVAL_CANDIDATE_IDENTITY_MISMATCH', hits: [] });
  });

  it('rejects a source revision map that is incomplete or contains an ungranted source', async () => {
    const fetchImpl = vi.fn();
    const adapter = makeRetriever({ enabled: true, httpUrl: 'http://retrieval.test:8100', fetchImpl });
    const incomplete = await adapter.retrieve({
      query: 'needle', limit: 5,
      context: { ...context, sourceRevision: undefined, sourceRevisionByRef: { 'src/a.ts': `sha256:${'1'.repeat(64)}` }, allowedSourceRefs: ['src/a.ts', 'src/b.ts'] },
    });
    expect(incomplete).toMatchObject({ status: 'AUTHORIZATION_BLOCKED', errorCode: 'GO_RETRIEVAL_SOURCE_REVISION_MAP_INVALID' });
    const extra = await adapter.retrieve({
      query: 'needle', limit: 5,
      context: { ...context, sourceRevision: undefined, sourceRevisionByRef: { 'src/a.ts': `sha256:${'1'.repeat(64)}`, 'src/other.ts': `sha256:${'2'.repeat(64)}` }, allowedSourceRefs: ['src/a.ts'] },
    });
    expect(extra).toMatchObject({ status: 'AUTHORIZATION_BLOCKED', errorCode: 'GO_RETRIEVAL_SOURCE_REVISION_MAP_INVALID' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('returns hits only when each candidate matches the request identity', async () => {
    const fetchImpl = vi.fn(async () => response({
      chunks: [{
        packet_key: 'packet-1', source_ref: 'src/a.ts', content_hash: 'sha256:content', score: 0.8,
        workspace_revision: context.workspaceRevision, source_revision: context.sourceRevision,
        representation_id: context.representationId, representation_revision: context.representationRevision,
        chunk_id: 'candidate-1',
      }],
      representation_used: context.representationId,
      representation_revision: context.representationRevision,
      embedding_model_id: context.embeddingModelId,
      embedding_model_revision: context.embeddingModelRevision,
      request_id: context.requestId,
      task_id: context.taskId,
    }));
    const adapter = makeRetriever({ enabled: true, httpUrl: 'http://retrieval.test:8100', fetchImpl });
    const result = await adapter.retrieve({ query: 'needle', limit: 5, context });
    expect(result.status).toBe('SUCCESS');
    expect(result.hits[0]).toMatchObject({ packetKey: 'packet-1', sourceRef: 'src/a.ts', representationId: 'semantic_768' });
  });

  it('rejects missing or non-finite backend scores instead of fabricating zero', async () => {
    const fetchImpl = vi.fn(async () => response({
      chunks: [{
        packet_key: 'packet-1', source_ref: 'src/a.ts', content_hash: 'sha256:content',
        workspace_revision: context.workspaceRevision, source_revision: context.sourceRevision,
        representation_id: context.representationId, representation_revision: context.representationRevision,
      }],
      representation_used: context.representationId,
      representation_revision: context.representationRevision,
      embedding_model_id: context.embeddingModelId,
      embedding_model_revision: context.embeddingModelRevision,
      request_id: context.requestId,
      task_id: context.taskId,
    }));
    const adapter = makeRetriever({ enabled: true, httpUrl: 'http://retrieval.test:8100', fetchImpl });
    await expect(adapter.retrieve({ query: 'needle', limit: 5, context })).resolves.toMatchObject({
      status: 'BACKEND_UNAVAILABLE', errorCode: 'GO_RETRIEVAL_SCORE_INVALID', hits: [],
    });
  });

  it('blocks an absent source grant and refuses a hit outside the grant', async () => {
    const fetchImpl = vi.fn(async () => response({
      chunks: [{
        packet_key: 'packet-other', source_ref: 'src/outside.ts', content_hash: 'sha256:content', score: 0.8,
        workspace_revision: context.workspaceRevision, source_revision: context.sourceRevision,
        representation_id: context.representationId, representation_revision: context.representationRevision,
      }],
      representation_used: context.representationId, representation_revision: context.representationRevision,
      embedding_model_id: context.embeddingModelId, embedding_model_revision: context.embeddingModelRevision,
      request_id: context.requestId, task_id: context.taskId,
    }));
    const adapter = makeRetriever({ enabled: true, httpUrl: 'http://retrieval.test:8100', fetchImpl });
    const denied = await adapter.retrieve({ query: 'needle', limit: 5, context: { ...context, allowedSourceRefs: [] } });
    expect(denied).toMatchObject({ status: 'AUTHORIZATION_BLOCKED', errorCode: 'GO_RETRIEVAL_SOURCE_ALLOWLIST_INVALID' });
    expect(fetchImpl).not.toHaveBeenCalled();
    const offScope = await adapter.retrieve({ query: 'needle', limit: 5, context });
    expect(offScope).toMatchObject({ status: 'AUTHORIZATION_BLOCKED', errorCode: 'GO_RETRIEVAL_CANDIDATE_OUTSIDE_SOURCE_GRANT', hits: [] });
  });

  it('distinguishes backend failure and representation fallback from a real zero-hit search', async () => {
    const failed = makeRetriever({
      enabled: true,
      httpUrl: 'http://retrieval.test:8100',
      fetchImpl: vi.fn(async () => response({ error_code: 'ATLAS_RETRIEVAL_ADAPTER_UNAVAILABLE' }, 503)),
    });
    expect((await failed.retrieve({ query: 'needle', limit: 5, context })).status).toBe('BACKEND_UNAVAILABLE');

    const mismatch = makeRetriever({
      enabled: true,
      httpUrl: 'http://retrieval.test:8100',
      fetchImpl: vi.fn(async () => response({
        chunks: [], representation_used: 'legacy_384', representation_revision: context.representationRevision,
        embedding_model_id: context.embeddingModelId, embedding_model_revision: context.embeddingModelRevision,
        request_id: context.requestId, task_id: context.taskId,
      })),
    });
    expect((await mismatch.retrieve({ query: 'needle', limit: 5, context })).status).toBe('REPRESENTATION_MISMATCH');
  });

  it('requires a separate EG2 projection digest on the response and each hit', async () => {
    const representationId = 'embeddinggemma2-trt-rtx-code-retrieval-doc-v1';
    const projectionRevision = `sha256:${'b'.repeat(64)}`;
    const eg2 = { ...context, representationId };
    const point = {
      packet_key: 'packet-1', source_ref: 'src/a.ts', content_hash: 'sha256:content', score: 0.4,
      workspace_revision: eg2.workspaceRevision, source_revision: eg2.sourceRevision,
      representation_id: representationId, representation_revision: String(eg2.representationRevision),
      projection_revision: projectionRevision,
    };
    const binding = {
      representation_used: representationId, representation_revision: eg2.representationRevision,
      embedding_model_id: eg2.embeddingModelId, embedding_model_revision: eg2.embeddingModelRevision,
      request_id: eg2.requestId, task_id: eg2.taskId,
    };
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce(response({ ...binding, chunks: [point] }))
      .mockResolvedValueOnce(response({
        ...binding, projection_revision: projectionRevision, chunks: [{ ...point, projection_revision: 'stale' }],
      }))
      .mockResolvedValueOnce(response({ ...binding, projection_revision: projectionRevision, chunks: [point] }));
    const adapter = makeRetriever({ enabled: true, httpUrl: 'http://retrieval.test:8100', fetchImpl });
    await expect(adapter.retrieve({ query: 'needle', limit: 5, context: eg2 })).resolves.toMatchObject({
      status: 'REPRESENTATION_MISMATCH', errorCode: 'EG2_MRL_PROJECTION_BINDING_MISSING',
    });
    expect(fetchImpl).not.toHaveBeenCalled();
    const input = { query: 'needle', limit: 5, context: { ...eg2, projectionRevision } };
    await expect(adapter.retrieve(input)).resolves.toMatchObject({
      status: 'REPRESENTATION_MISMATCH', errorCode: 'GO_RETRIEVAL_RESPONSE_BINDING_MISMATCH',
    });
    await expect(adapter.retrieve(input)).resolves.toMatchObject({
      status: 'REPRESENTATION_MISMATCH', errorCode: 'GO_RETRIEVAL_CANDIDATE_IDENTITY_MISMATCH',
    });
    await expect(adapter.retrieve(input)).resolves.toMatchObject({
      status: 'SUCCESS', hits: [{ projectionRevision, representationRevision: 2 }],
    });
    expect(JSON.parse(String(fetchImpl.mock.calls[0]?.[1]?.body))).toMatchObject({
      projection_revision: projectionRevision, representation_revision: 2,
    });
  });
});
