// @vitest-environment node
import path from 'node:path';
import { describe, expect, it, vi, beforeEach } from 'vitest';

const {
  memoryStore,
  mkdirMock,
  writeFileMock,
  readFileMock,
  existsSyncMock,
  searchMock,
  createAtlasSearchAdapterMock,
  persistKagDagRunFromStepsMock,
} = vi.hoisted(() => {
  const memoryStore = new Map<string, string>();

  function normalizePath(filePath: string): string {
    return path.isAbsolute(filePath) ? path.normalize(filePath) : path.normalize(path.resolve(process.cwd(), filePath));
  }

  const mkdirMock = vi.fn().mockResolvedValue(undefined);
  const writeFileMock = vi.fn(async (filePath: string, data: string) => {
    memoryStore.set(normalizePath(filePath), data);
  });
  const readFileMock = vi.fn(async (filePath: string) => {
    const content = memoryStore.get(normalizePath(filePath));
    if (content === undefined) throw new Error(`missing test file: ${filePath}`);
    return content;
  });
  const existsSyncMock = vi.fn((filePath: string) => memoryStore.has(normalizePath(filePath)));

  const searchMock = vi.fn(async () => ({
    packets: [{ packetKey: 'pkt-1', title: 'Packet 1' }],
    metadata: {
      query: 'semantic search workflow proof',
      candidatesRetrieved: 1,
      candidatesFused: 1,
      candidatesScored: 1,
      candidatesReranked: 1,
      candidatesPostProcessed: 0,
      durationMs: 1,
      stages: {
        retrieve: 1,
        fuse: 0,
        score: 0,
        hydrate: 0,
        rerank: 0,
        postProcess: 0,
      },
    },
    provenance: {
      retrievalSources: ['qdrant'],
      fusionMethod: 'rrf',
      rerankModel: 'none',
      rerankerUsed: false,
      promotionAttempted: false,
    },
    topPacketKeys: ['pkt-1'],
  }));

  const createAtlasSearchAdapterMock = vi.fn(() => ({ search: searchMock }));
  const persistKagDagRunFromStepsMock = vi.fn(async () => null);

  return { memoryStore, mkdirMock, writeFileMock, readFileMock, existsSyncMock, searchMock, createAtlasSearchAdapterMock, persistKagDagRunFromStepsMock };
});

vi.mock('node:fs', () => ({
  existsSync: existsSyncMock,
  promises: {
    mkdir: mkdirMock,
    writeFile: writeFileMock,
    readFile: readFileMock,
  },
}));

vi.mock('$lib/server/mcp/atlas-tools-client.js', () => ({
  buildStreamPreamble: vi.fn(async () => ({ intent: null, rag: null })),
}));

vi.mock('$lib/server/atlas/retrieval/search-runtime-adapter.js', () => ({
  createAtlasSearchAdapter: createAtlasSearchAdapterMock,
}));

vi.mock('$lib/server/search/rust-napi-search-backend.js', () => ({
  RustNapiSearchBackend: vi.fn(),
}));

vi.mock('$lib/server/features/ai/ace/kag-dag-runner.js', () => ({
  persistKagDagRunFromSteps: persistKagDagRunFromStepsMock,
}));

vi.mock('./embedding-service.js', () => ({
  embedQueryForLane: vi.fn(),
}));

import { loadDailyGraphifyBoard } from '../atlas/board/daily-graphify-board.js';
import { runSemanticSearchWorkflow, SemanticSearchWorkflowRequestSchema } from './semantic-search-workflow.js';

describe('semantic search workflow', () => {
  it('propagates an unavailable retrieval lane instead of producing empty ACE context', async () => {
    searchMock.mockResolvedValueOnce({
      packets: [], topPacketKeys: [],
      metadata: { query: 'test', candidatesRetrieved: 0, candidatesFused: 0, candidatesScored: 0,
        candidatesReranked: 0, candidatesPostProcessed: 0, durationMs: 1,
        stages: { retrieve: 1, fuse: 0, score: 0, hydrate: 0, rerank: 0, postProcess: 0 },
        laneReceipts: [{ status: 'unavailable', error: 'GO_RETRIEVAL_BACKEND_UNAVAILABLE:HTTP_503' }] },
      provenance: { retrievalSources: [], fusionMethod: 'rrf', rerankModel: 'none', rerankerUsed: false, promotionAttempted: false },
    } as never);
    await expect(runSemanticSearchWorkflow(
      SemanticSearchWorkflowRequestSchema.parse({ query: 'test' }),
      { userId: 'actor', taskId: 'task', actorGrant: {} as never,
        retrievalScope: { workspaceId: 'ws', workspaceRevision: 'ws:1', sourceRevision: 'src:1',
          representationId: 'embeddinggemma2', representationRevision: 1, embeddingModelId: 'eg2', embeddingModelRevision: 'r1' } },
    )).rejects.toMatchObject({ status: 503 });
  });
  beforeEach(() => {
    memoryStore.clear();
    mkdirMock.mockClear();
    writeFileMock.mockClear();
    readFileMock.mockClear();
    existsSyncMock.mockClear();
    searchMock.mockClear();
    createAtlasSearchAdapterMock.mockClear();
    persistKagDagRunFromStepsMock.mockClear();
  });

  it('persists a workflow report and makes it readable by the daily board loader', async () => {
    const result = await runSemanticSearchWorkflow(
      {
        query: 'semantic search workflow proof',
        topK: 3,
        includeWorkflowPreamble: false,
        includeAcePacket: true,
        compareRustShadow: false,
        withGraphExpansion: false,
        persistReport: true,
        filters: {
          includeGenerated: false,
          includeLegacy: false,
        },
      },
      { userId: null, caseId: 'smoke-phase-109' },
    );

    expect(result.workflowState).toBe('COMPLETE');
    expect(searchMock).toHaveBeenCalledWith(expect.objectContaining({
      withGraphExpansion: false,
    }));
    expect(result.contextManifestShadow).toMatchObject({
      status: 'UNAVAILABLE',
      reason: 'REVISION_QUALIFIED_FEATURE_SOURCE_PROVIDER_NOT_CONFIGURED',
      writesPerformed: false,
      canonicalAuthority: false,
      rankingPromotion: false,
    });
    expect(writeFileMock).toHaveBeenCalled();
    expect(memoryStore.size).toBeGreaterThan(0);

    const board = await loadDailyGraphifyBoard();
    expect(board.workflowState).toBe('COMPLETE');
    expect(board.workflowDag.length).toBeGreaterThan(0);
    expect(board.recommendationSource).toContain('semantic-search-workflow.json');
    expect(board.temporalRecommendations).toHaveLength(0);
  });

  it('carries bounded query classification through the real workflow caller', async () => {
    const result = await runSemanticSearchWorkflow({
      query: 'Find the code that connects Valkey caching to the ACE assembler using Drizzle ORM repo:sveltekit-frontend and explain its behavior',
      topK: 5,
      includeWorkflowPreamble: false,
      includeAcePacket: true,
      compareRustShadow: false,
      withGraphExpansion: true,
      persistReport: false,
    });

    expect(result.metadata.queryClassification).toMatchObject({
      schema: 'atlas.query-classification.v1',
      producerRevision: 'semantic-search-workflow-v1',
      domains: ['ace', 'cache'],
      packageCandidates: ['@sveltejs/kit', 'drizzle-orm'],
      repositoryScopeCandidates: ['sveltekit-frontend'],
      retrievalNeeds: { lexical: true, ast: true, semantic: true, graph: true },
      operation: 'INSPECT',
    });
    expect(result.workflowDag).toContainEqual(expect.objectContaining({
      name: 'classify_query_intent',
      status: 'completed',
      detail: 'domains=ace,cache; ast=true; graph=true',
    }));
    expect(searchMock).toHaveBeenCalledWith(expect.objectContaining({
      withGraphExpansion: true,
      lexicalExpansion: expect.arrayContaining(['drizzle-orm', '@sveltejs/kit']),
    }));
    expect(searchMock.mock.calls[0]?.[0]).not.toHaveProperty('workspaceRevision');
    expect(result.graphExpansionStatus).toBe('BLOCKED_TRUSTED_WORKSPACE_REVISION_MISSING');
    expect(result.metadata.queryClassification).not.toHaveProperty('canonicalAuthority');
  });

  it('rejects caller-supplied workspace authority instead of forwarding it to SearchRuntime', async () => {
    await expect(runSemanticSearchWorkflow({
      query: 'Find route helpers repo:sveltekit-frontend',
      workspaceRevision: `sha256:${'a'.repeat(64)}`,
      topK: 2,
      withGraphExpansion: true,
    } as never)).rejects.toThrow();

    expect(searchMock).not.toHaveBeenCalled();
  });

  it('propagates only the server request signal through the workflow adapter', async () => {
    const controller = new AbortController();
    await runSemanticSearchWorkflow({
      query: 'bounded retrieval request',
      topK: 2,
      includeWorkflowPreamble: false,
      includeAcePacket: false,
      compareRustShadow: false,
      withGraphExpansion: false,
      persistReport: false,
    }, { signal: controller.signal });

    expect(searchMock).toHaveBeenCalledWith(expect.any(Object), { signal: controller.signal });
  });

  it('carries the server-admitted EG2 scope and refuses request-body actor identity', async () => {
    const input = {
      query: 'bounded EG2 search', userId: 'body-actor', topK: 2,
      representationId: 'embeddinggemma2-trt-rtx-code-retrieval-doc-v1',
      includeWorkflowPreamble: false, includeAcePacket: false,
      compareRustShadow: false, withGraphExpansion: false, persistReport: false,
    };
    const retrievalScope = {
      workspaceId: 'workspace-1', workspaceRevision: 'sha256:workspace', sourceRevision: 'sha256:source',
      representationId: 'embeddinggemma2-trt-rtx-code-retrieval-doc-v1', representationRevision: 1,
      embeddingModelId: 'eg2-fixture', embeddingModelRevision: 'eg2-recipe',
    };
    await expect(runSemanticSearchWorkflow(input, { userId: 'server-actor', taskId: 'task-1' }))
      .rejects.toThrow('EG2_REPRESENTATION_REQUIRES_MATCHING_SERVER_SCOPE');
    await expect(runSemanticSearchWorkflow(input, { retrievalScope })).rejects.toThrow('RETRIEVAL_SCOPE_REQUIRES_SERVER_ACTOR_AND_TASK');
    expect(searchMock).not.toHaveBeenCalled();

    const actorGrant = {
      status: 'AUTHORIZED' as const, actorId: 'server-actor',
      workspaceId: 'workspace-1', workspaceRevision: 'sha256:workspace',
      repositoryIds: ['repo'], allowedSourceRefs: ['source.ts'], authorityRef: 'grant-fixture',
    };
    await runSemanticSearchWorkflow(input, { retrievalScope, userId: 'server-actor', taskId: 'task-1', actorGrant });
    expect(createAtlasSearchAdapterMock).toHaveBeenCalledWith(expect.objectContaining({ readOnly: true }));
    expect(persistKagDagRunFromStepsMock).not.toHaveBeenCalled();
    expect(searchMock).toHaveBeenCalledWith(expect.objectContaining({
      userId: 'server-actor', workspaceId: 'workspace-1', workspaceRevision: 'sha256:workspace',
      sourceRevision: 'sha256:source', representationId: retrievalScope.representationId, representationRevision: 1,
    }), expect.objectContaining({
      taskId: 'task-1', requireActorGrant: true, actorGrant,
      embeddingModelId: 'eg2-fixture', embeddingModelRevision: 'eg2-recipe',
    }));
  });

  it('suppresses SearchRuntime, KAG audit, and report writes in diagnostic read-only mode', async () => {
    await runSemanticSearchWorkflow({
      query: 'read-only search workflow',
      topK: 1,
      includeWorkflowPreamble: false,
      includeAcePacket: false,
      compareRustShadow: false,
      withGraphExpansion: false,
      persistReport: true,
    }, { diagnosticReadOnly: true });

    expect(createAtlasSearchAdapterMock).toHaveBeenCalledWith(expect.objectContaining({ readOnly: true }));
    expect(persistKagDagRunFromStepsMock).not.toHaveBeenCalled();
    expect(writeFileMock).not.toHaveBeenCalled();
  });

  it('does not opt into diagnostic mode unless explicitly requested', async () => {
    await runSemanticSearchWorkflow({
      query: 'default search workflow',
      topK: 1,
      includeWorkflowPreamble: false,
      includeAcePacket: false,
      compareRustShadow: false,
      withGraphExpansion: false,
      persistReport: false,
    });

    expect(createAtlasSearchAdapterMock).toHaveBeenCalledWith(expect.not.objectContaining({ readOnly: true }));
    expect(persistKagDagRunFromStepsMock).toHaveBeenCalledTimes(1);
  });
});
