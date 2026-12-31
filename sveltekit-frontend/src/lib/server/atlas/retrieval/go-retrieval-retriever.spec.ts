import { describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { goCodebaseCandidateSnapshotChecksumV1 } from './go-codebase-receipt-v1.js';
import { materializeCandidateOrdinalMap } from '../features/canonical-candidate-v1.js';
import { createWorkspaceHeadV1 } from '../workspace/workspace-event-sourcing-v1.js';
import { startOrdinalEpochReplayV1 } from '../workspace/ordinal-epoch-replay-v1.js';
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

describe('HTTP ordinal read fence', () => {
  const sha = (c: string) => 'sha256:' + c.repeat(64);
  const head = createWorkspaceHeadV1({ workspaceId: 'repo:fixture', baseSnapshotRevision: sha('a'), deltaRootChecksum: sha('b') });
  const map = materializeCandidateOrdinalMap({
    workspaceRevision: head.workspaceHeadRevision, candidateSnapshotRevision: 'snapshot:fixture', producerRevision: 'fixture:v1',
    candidates: [{ canonicalId: 'chunk:fixture', packetKey: 'packet:fixture', sourceRef: 'src/fixture.ts',
      treeNodeId: null, symbolVersionId: null, workspaceRevision: head.workspaceHeadRevision,
      sourceRevision: sha('c'), graphRevision: null, semanticRevision: '2', degradedIdentity: false, evidenceRefs: [],
      representationBindings: [{ representationId: 'semantic_768', family: 'EMBEDDINGGEMMA_MRL', dimensions: 768,
        modelRevision: 'model:fixture', projectionKind: 'NONE', sourceRepresentationId: null, projectionRevision: null,
        normalized: true, available: true, availabilityReason: null }] }],
  });
  const epoch = { ordinalMapChecksum: map.ordinalMapChecksum, dagEpoch: 'dag:1', graphWatermark: 'graph:1' };
  const state = startOrdinalEpochReplayV1({ ordinalMap: map, head, ...epoch, eligibleOrdinals: [0] });
  const ctx = { ...context, workspaceId: head.workspaceId, workspaceRevision: head.workspaceHeadRevision,
    sourceRevision: sha('c'), allowedSourceRefs: ['src/fixture.ts'], receiptPacketKey: 'packet:fixture', receiptPacketRevision: 'revision:fixture' };
  const chunk = { chunk_id: 'chunk:fixture', candidate_id: 'chunk:fixture', candidate_ordinal: 0, packet_key: 'packet:fixture', source_ref: 'src/fixture.ts',
    source_revision: sha('c'), workspace_revision: ctx.workspaceRevision, content_hash: 'hash',
    representation_id: 'semantic_768', representation_revision: '2', score: 0.75, canonical_lineage_status: 'QUALIFIED' };
  function payload() {
    const output = goCodebaseCandidateSnapshotChecksumV1([{ candidateId: chunk.candidate_id, candidateOrdinal: 0,
      packetKey: chunk.packet_key, sourceRef: chunk.source_ref, sourceRevision: chunk.source_revision,
      workspaceRevision: chunk.workspace_revision, contentHash: chunk.content_hash, representationId: chunk.representation_id,
      representationRevision: chunk.representation_revision, score: chunk.score, canonicalLineageStatus: 'QUALIFIED' }]);
    const fields = ['atlas.tool-receipt.v2', 'receipt:fixture', ctx.requestId, 'atlas.retrieve', ctx.runId, ctx.workspaceId,
      ctx.workspaceRevision, ctx.receiptPacketKey, ctx.receiptPacketRevision, ctx.sourceRevision, 'true', '1', 'PASS', output, ''];
    return { chunks: [chunk], representation_used: ctx.representationId, representation_revision: ctx.representationRevision,
      embedding_model_id: ctx.embeddingModelId, embedding_model_revision: ctx.embeddingModelRevision, request_id: ctx.requestId, task_id: ctx.taskId,
      receipt: { schema: fields[0], receipt_id: fields[1], tool_call_id: ctx.requestId, tool_name: 'atlas.retrieve', run_id: ctx.runId,
        workspace_id: ctx.workspaceId, workspace_revision: ctx.workspaceRevision, packet_key: ctx.receiptPacketKey,
        packet_revision: ctx.receiptPacketRevision, source_revision: ctx.sourceRevision, succeeded: true, evidence_count: 1,
        validation_status: 'PASS', output_checksum: output, writes_performed: false, canonical_authority: false,
        receipt_checksum: 'sha256:' + createHash('sha256').update(fields.join(String.fromCharCode(0))).digest('hex') } };
  }
  const current = async () => ({ ...epoch, workspaceId: head.workspaceId, workspaceHeadRevision: head.workspaceHeadRevision });
  it('narrows requests and accepts a verified current candidate', async () => {
    const fetchImpl = vi.fn(async () => response(payload()));
    const adapter = makeRetriever({ enabled: true, httpUrl: 'http://retrieval.test', fetchImpl,
      ordinalFence: { state, readCurrent: current, readAuthorizedCandidateIds: async () => ['chunk:fixture'] } });
    const result = await adapter.retrieve({ query: 'fixture', limit: 5, context: ctx });
    expect(result.errorCode).toBeUndefined();
    expect(result.status).toBe('SUCCESS');
    expect(JSON.parse(String(fetchImpl.mock.calls[0]?.[1]?.body))).toMatchObject({ packet_keys: ['packet:fixture'], source_refs: ['src/fixture.ts'] });
  });
  it('accepts the registered collection digest separately from the numeric runtime revision', async () => {
    const identity = sha('e');
    const { schema: _schema, candidateOrdinal: _ordinal, candidateSnapshotRevision: _snapshot, ...candidate } = map.candidates[0]!;
    const digestMap = materializeCandidateOrdinalMap({
      workspaceRevision: head.workspaceHeadRevision, candidateSnapshotRevision: 'snapshot:fixture', producerRevision: 'fixture:v1',
      candidates: [{ ...candidate, semanticRevision: identity }],
    });
    const digestState = startOrdinalEpochReplayV1({ ordinalMap: digestMap, head,
      dagEpoch: epoch.dagEpoch, graphWatermark: epoch.graphWatermark, eligibleOrdinals: [0] });
    const original = { ...chunk };
    try {
      chunk.representation_revision = identity;
      const adapter = makeRetriever({ enabled: true, httpUrl: 'http://retrieval.test', fetchImpl: async () => response(payload()),
        ordinalFence: { state: digestState, readCurrent: async () => ({ ...await current(), ordinalMapChecksum: digestMap.ordinalMapChecksum }),
          readAuthorizedCandidateIds: async () => ['chunk:fixture'] } });
      expect(await adapter.retrieve({ query: 'fixture', limit: 5, context: { ...ctx, representationIdentityRevision: identity } }))
        .toMatchObject({ status: 'SUCCESS', hits: [{ representationRevision: ctx.representationRevision }] });
      expect((await adapter.retrieve({ query: 'fixture', limit: 5, context: { ...ctx, representationIdentityRevision: sha('f') } })).status)
        .toBe('REPRESENTATION_MISMATCH');
    } finally { Object.assign(chunk, original); }
  });
  it('rejects authorization revocation and stale heads on readback', async () => {
    let reads = 0;
    const adapter = makeRetriever({ enabled: true, httpUrl: 'http://retrieval.test', fetchImpl: async () => response(payload()),
      ordinalFence: { state, readCurrent: current, readAuthorizedCandidateIds: async () => ++reads === 1 ? ['chunk:fixture'] : [] } });
    expect((await adapter.retrieve({ query: 'fixture', limit: 5, context: ctx })).status).toBe('AUTHORIZATION_BLOCKED');
    let heads = 0;
    const stale = makeRetriever({ enabled: true, httpUrl: 'http://retrieval.test', fetchImpl: async () => response(payload()),
      ordinalFence: { state, readCurrent: async () => ({ ...await current(), workspaceHeadRevision: ++heads === 1 ? head.workspaceHeadRevision : sha('d') }),
        readAuthorizedCandidateIds: async () => ['chunk:fixture'] } });
    expect((await stale.retrieve({ query: 'fixture', limit: 5, context: ctx })).errorCode).toBe('ORDINAL_EPOCH_STALE');
  });
  it('rejects a head change while the Go request is in flight', async () => {
    let changed = false;
    const adapter = makeRetriever({ enabled: true, httpUrl: 'http://retrieval.test',
      fetchImpl: async () => { changed = true; return response(payload()); },
      ordinalFence: { state, readCurrent: async () => ({ ...await current(),
        workspaceHeadRevision: changed ? sha('d') : head.workspaceHeadRevision }),
        readAuthorizedCandidateIds: async () => ['chunk:fixture'] } });
    expect((await adapter.retrieve({ query: 'fixture', limit: 5, context: ctx })).errorCode).toBe('ORDINAL_EPOCH_STALE');
  });
  it('rejects modified receipts and substituted candidates', async () => {
    const bad = payload(); bad.receipt.receipt_checksum = sha('d');
    const adapter = makeRetriever({ enabled: true, httpUrl: 'http://retrieval.test', fetchImpl: async () => response(bad),
      ordinalFence: { state, readCurrent: current, readAuthorizedCandidateIds: async () => ['chunk:fixture'] } });
    expect((await adapter.retrieve({ query: 'fixture', limit: 5, context: ctx })).errorCode).toBe('GO_RETRIEVAL_ORDINAL_RECEIPT_INVALID');
    const substituted = payload();
    substituted.chunks = [{ ...chunk, chunk_id: 'qdrant:projection-id' }];
    const other = makeRetriever({ enabled: true, httpUrl: 'http://retrieval.test', fetchImpl: async () => response(substituted),
      ordinalFence: { state, readCurrent: current, readAuthorizedCandidateIds: async () => ['chunk:fixture'] } });
    expect((await other.retrieve({ query: 'fixture', limit: 5, context: ctx })).errorCode).toBe('GO_RETRIEVAL_ORDINAL_CANDIDATE_REJECTED');
  });
});

describe('Go Retrieval retriever request and outcome contract', () => {
  it('uses the query encoder while admitting only the bound stored chunk lineage', async () => {
    const projectionRevision = `sha256:${'b'.repeat(64)}`;
    const scoped = { ...context, workspaceRevision: `sha256:${'c'.repeat(64)}`, sourceRevision: `sha256:${'d'.repeat(64)}`,
      representationId: 'semantic_768_eg2_trt_rtx_v1', representationIdentityRevision: `sha256:${'e'.repeat(64)}`, projectionRevision,
      queryEncoder: { representationId: 'embeddinggemma2_768', embeddingModelId: 'cpu-eg2', embeddingModelRevision: 'cpu-eg2-revision' } };
    const row = { candidate_id: 'fullrepo:src/a.ts:0', chunk_id: 'fullrepo:src/a.ts:0', packet_key: 'packet:a', source_ref: 'src/a.ts',
      workspace_revision: scoped.workspaceRevision, source_revision: scoped.sourceRevision, representation_id: scoped.representationId,
      representation_revision: scoped.representationIdentityRevision, projection_revision: projectionRevision,
      content_hash: 'f'.repeat(64), score: 0.5, canonical_lineage_status: 'QUALIFIED',
      physical_chunk_row_id: '0000136c-8cbb-4188-a860-28dce80d3b87', lineage_binding_checksum: '1'.repeat(64), lineage_producer_revision: 'fixture:v1' };
    const fetchImpl = vi.fn(async (_url: Parameters<typeof fetch>[0], init?: RequestInit) => {
      expect(typeof init?.body).toBe('string');
      const body = JSON.parse(init?.body as string);
      expect(body).toMatchObject({ representation_id: 'embeddinggemma2_768', embedding_model_id: 'cpu-eg2', projection_revision: projectionRevision });
      return response({ request_id: scoped.requestId, task_id: scoped.taskId, representation_used: scoped.queryEncoder.representationId,
        representation_revision: scoped.representationRevision, projection_revision: projectionRevision,
        embedding_model_id: scoped.queryEncoder.embeddingModelId, embedding_model_revision: scoped.queryEncoder.embeddingModelRevision, chunks: [row] });
    });
    const adapter = makeRetriever({ enabled: true, httpUrl: 'http://retrieval.test', fetchImpl });
    const result = await adapter.retrieve({ query: 'fixture', limit: 2, context: scoped });
    expect(result.hits[0]).toMatchObject({ representationId: scoped.representationId,
      lineage: { physicalChunkRowId: row.physical_chunk_row_id, canonicalChunkId: row.candidate_id } });
    row.source_revision = `sha256:${'a'.repeat(64)}`;
    await expect(adapter.retrieve({ query: 'fixture', limit: 2, context: scoped })).resolves.toMatchObject({
      errorCode: 'GO_RETRIEVAL_CANDIDATE_IDENTITY_MISMATCH', hits: [],
    });
    row.source_revision = scoped.sourceRevision;
    row.physical_chunk_row_id = '';
    await expect(adapter.retrieve({ query: 'fixture', limit: 2, context: scoped })).resolves.toMatchObject({
      errorCode: 'GO_RETRIEVAL_CANDIDATE_LINEAGE_MISSING', hits: [],
    });
  });
  it('requires the independently verified query digest to be echoed by Go', async () => {
    const digest = `sha256:${'d'.repeat(64)}`;
    const bound = { ...context, expectedQueryVectorSha256: digest };
    const binding = { chunks: [], representation_used: context.representationId,
      representation_revision: context.representationRevision, embedding_model_id: context.embeddingModelId,
      embedding_model_revision: context.embeddingModelRevision, request_id: context.requestId, task_id: context.taskId };
    const fetchImpl = vi.fn().mockResolvedValueOnce(response(binding))
      .mockResolvedValueOnce(response({ ...binding, verified_query_vector_sha256: digest }));
    const adapter = makeRetriever({ enabled: true, httpUrl: 'http://retrieval.test:8100', fetchImpl });
    await expect(adapter.retrieve({ query: 'needle', limit: 5, context: bound })).resolves.toMatchObject({ status: 'REPRESENTATION_MISMATCH' });
    await expect(adapter.retrieve({ query: 'needle', limit: 5, context: bound })).resolves.toMatchObject({ status: 'ZERO_HITS', verifiedQueryVectorSha256: digest });
    expect(JSON.parse(String(fetchImpl.mock.calls[0]?.[1]?.body)).expected_query_vector_sha256).toBe(digest);
  });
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
