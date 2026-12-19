import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import * as grpc from '@grpc/grpc-js';
import { load } from '@grpc/proto-loader';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { createAtlasRuntimeContext, RuntimeToolReceiptV1Schema } from './atlas-runtime-context.js';
import { materializeCandidateOrdinalMap } from './features/canonical-candidate-v1.js';
import { createWorkspaceHeadV1 } from './workspace/workspace-event-sourcing-v1.js';
import { startOrdinalEpochReplayV1 } from './workspace/ordinal-epoch-replay-v1.js';
import {
  buildContextFromGo,
  closeRetrievalGrpcClient,
  retrieveFromGo,
  goCodebaseCandidateSnapshotChecksumV1,
  validatePacketFromGo,
} from './go-retrieval-grpc-client.js';

const environment = vi.hoisted(() => ({
  // This suite runs against an in-process gRPC fixture and must never connect to a live database.
  DATABASE_URL: 'postgresql://fixture:fixture@127.0.0.1:1/fixture',
  RETRIEVAL_GRPC_URL: '',
  GO_RETRIEVAL_HTTP_URL: '',
}));
vi.mock('$lib/server/env.server.js', () => ({ ENV: environment }));

const unqualifiedRuntime = createAtlasRuntimeContext({
  runId: 'run',
  threadId: 'thread',
  resourceId: 'resource',
  workspaceId: 'workspace',
  packetKey: 'packet',
});

const qualifiedRuntime = createAtlasRuntimeContext({
  runId: 'run-p1-vertical-slice',
  threadId: 'thread-p1',
  resourceId: 'resource-p1',
  workspaceId: 'deeds-2026q4',
  workspaceRevision: 'rev:workspace:p1-001',
  packetKey: 'ace:packet:31954764ce55',
  packetRevision: 'rev:packet:p1-001',
  sourceRevision: 'rev:source:p1-001',
  correlationId: 'toolcall-p1-001',
});

let grpcServer: grpc.Server;
let lastMetadata: grpc.Metadata | null = null;
let lastRequest: Record<string, any> | null = null;

function buildGoProtoReceipt(ctx: Record<string, string>, succeeded: boolean, evidenceCount: number, validationStatus: string, errorCode = '', outputChecksum = 'sha256:aaaabbbbccccddddeeeeffff0000111122223333444455556666777788889999') {
  const receiptId = `receipt:${ctx.runId}:${ctx.toolCallId}`;
  const checksumInput = [
    'atlas.tool-receipt.v2',
    receiptId,
    ctx.toolCallId,
    'atlas.retrieve',
    ctx.runId,
    ctx.workspaceId,
    ctx.workspaceRevision,
    ctx.packetKey,
    ctx.packetRevision,
    ctx.sourceRevision ?? '',
    String(succeeded),
    String(evidenceCount),
    validationStatus,
    outputChecksum,
    errorCode,
  ].join('\x00');
  const receiptChecksum = `sha256:${createHash('sha256').update(checksumInput).digest('hex')}`;
  return {
    schema: 'atlas.tool-receipt.v2',
    receiptId,
    receiptChecksum,
    toolCallId: ctx.toolCallId,
    toolName: 'atlas.retrieve',
    runId: ctx.runId,
    workspaceId: ctx.workspaceId,
    workspaceRevision: ctx.workspaceRevision,
    packetKey: ctx.packetKey,
    packetRevision: ctx.packetRevision,
    sourceRevision: ctx.sourceRevision ?? '',
    succeeded,
    errorCode: errorCode || undefined,
    retrievalConfidence: 0.92,
    evidenceCount,
    validationStatus,
    outputChecksum,
    writesPerformed: false,
    canonicalAuthority: false,
  };
}

beforeAll(async () => {
  grpcServer = new grpc.Server();
  const protoPath = resolve(process.cwd(), '../proto/active/retrieval.proto');
  const definition = await load(protoPath, {
    includeDirs: [resolve(process.cwd(), '../proto/active'), resolve(process.cwd(), '../proto')],
    keepCase: false,
    longs: Number,
    enums: String,
    defaults: true,
    oneofs: true,
  });
  const descriptor = grpc.loadPackageDefinition(definition) as unknown as {
    yorha: { retrieval: { RetrievalService: grpc.ServiceClientConstructor } };
  };
  grpcServer.addService(descriptor.yorha.retrieval.RetrievalService.service, {
    searchCodebase: (
      call: grpc.ServerUnaryCall<{ query: string; limit: number; atlasContext: Record<string, string> }, unknown>,
      callback: grpc.sendUnaryData<unknown>,
    ) => {
      lastMetadata = call.metadata;
      lastRequest = call.request;
      const auth = call.metadata.get('authorization')[0];
      if (call.request.query === 'REQUIRE_AUTH' && auth !== 'Bearer secret-operator-token') {
        callback({ code: grpc.status.UNAUTHENTICATED, message: 'INVALID_OPERATOR_TOKEN' });
        return;
      }
      if (call.request.query === 'SLOW_QUERY') {
        const timer = setTimeout(() => {
          callback(null, { chunks: [], totalMs: 250, representationUsed: 'semantic_768' });
        }, 250);
        call.on('cancelled', () => clearTimeout(timer));
        return;
      }
      if (call.request.query === 'REVIEW_REQUIRED_QUERY') {
        const ctx = call.request.atlasContext ?? {};
        callback(null, {
          chunks: [],
          totalMs: 6,
          representationUsed: 'semantic_768',
          receipt: buildGoProtoReceipt(ctx, true, 3, 'REVIEW_REQUIRED', 'SOURCE_BINDING_MISSING_OR_MISMATCH'),
        });
        return;
      }
      const ctx = call.request.atlasContext ?? {};
      if (call.request.query === 'ORDINAL_FIXTURE') {
        const chunk = { candidateId: 'chunk:fixture', candidateOrdinal: 0, packetKey: 'packet:fixture',
          sourceRef: 'src/fixture.ts', sourceRevision: ctx.sourceRevision, workspaceRevision: ctx.workspaceRevision,
          contentHash: 'fixture:hash', representationId: 'semantic_768', representationRevision: 'rep:fixture',
          score: 0.75, canonicalLineageStatus: 'QUALIFIED' };
        callback(null, { chunks: [chunk], representationUsed: 'semantic_768',
          receipt: buildGoProtoReceipt(ctx, true, 1, 'PASS', '', goCodebaseCandidateSnapshotChecksumV1([chunk])) });
        return;
      }
      const chunk = {
        chunkId: 'cand-101',
        filePath: 'src/lib/server/atlas/go-retrieval-grpc-client.ts',
        kind: 'server',
        score: 0.92,
        packetKey: ctx.packetKey || 'ace:packet:31954764ce55',
        sourceRef: 'src/lib/server/atlas/go-retrieval-grpc-client.ts',
        contentHash: 'sha256:1234567890abcdef',
        workspaceRevision: ctx.workspaceRevision,
        sourceRevision: ctx.sourceRevision,
        representationId: 'semantic_768',
        representationRevision: 'sha256:rep768',
        candidateId: 'cand-101',
        candidateOrdinal: 101,
        canonicalLineageStatus: 'QUALIFIED',
      };
      callback(null, {
        chunks: [chunk],
        totalMs: 4,
        representationUsed: 'semantic_768',
        receipt: buildGoProtoReceipt(ctx, true, 1, 'PASS', '', goCodebaseCandidateSnapshotChecksumV1([{
          ...chunk, workspaceRevision: chunk.workspaceRevision ?? '', sourceRevision: chunk.sourceRevision ?? '',
        }])),
      });
    },
  });
  const port = await new Promise<number>((accept, reject) =>
    grpcServer.bindAsync('127.0.0.1:0', grpc.ServerCredentials.createInsecure(), (err, boundPort) =>
      err ? reject(err) : accept(boundPort),
    ),
  );
  environment.RETRIEVAL_GRPC_URL = `127.0.0.1:${port}`;
});

afterAll(async () => {
  await closeRetrievalGrpcClient();
  grpcServer?.forceShutdown();
});

describe('Go retrieval P1 gRPC vertical slice (revision admission, auth, deadlines, cancellation, receipt validation)', () => {
  it('rejects retrieval before client creation when runtime is revision-unqualified', async () => {
    await expect(retrieveFromGo(unqualifiedRuntime, 'query')).rejects.toThrow('ATLAS_RUNTIME_REVISION_UNQUALIFIED');
  });

  it('rejects context assembly before client creation when runtime is revision-unqualified', async () => {
    await expect(buildContextFromGo(unqualifiedRuntime, ['packet'])).rejects.toThrow('ATLAS_RUNTIME_REVISION_UNQUALIFIED');
  });

  it('rejects packet validation before client creation when runtime is revision-unqualified', async () => {
    await expect(validatePacketFromGo(unqualifiedRuntime, 'packet', {})).rejects.toThrow('ATLAS_RUNTIME_REVISION_UNQUALIFIED');
  });

  it('executes an authenticated, revision-bound native gRPC SearchCodebase request and validates the returned receipt', async () => {
    const res = await retrieveFromGo(qualifiedRuntime, 'SearchCodebase vertical slice', {
      topK: 4,
      authToken: 'secret-operator-token',
      disableHttpFallback: true,
    });
    expect(res.workspaceRevision).toBe('rev:workspace:p1-001');
    expect(res.evidence).toHaveLength(1);
    expect(res.evidence[0]).toMatchObject({
      packetKey: 'ace:packet:31954764ce55',
      sourceRef: 'src/lib/server/atlas/go-retrieval-grpc-client.ts',
      sourceRevision: 'rev:source:p1-001',
      contentHash: 'sha256:1234567890abcdef',
    });
    expect(res.receipt).toBeDefined();
    expect(RuntimeToolReceiptV1Schema.safeParse(res.receipt).success).toBe(true);
    expect(lastMetadata?.get('authorization')[0]).toBe('Bearer secret-operator-token');
    expect(lastMetadata?.get('workspace-revision')[0]).toBe('rev:workspace:p1-001');
    expect(lastMetadata?.get('packet-key')[0]).toBe('ace:packet:31954764ce55');
  });

  it('propagates UNAUTHENTICATED gRPC error when auth token is invalid and HTTP fallback is disabled', async () => {
    await expect(
      retrieveFromGo(qualifiedRuntime, 'REQUIRE_AUTH', {
        authToken: 'wrong-token',
        disableHttpFallback: true,
      }),
    ).rejects.toThrow(/INVALID_OPERATOR_TOKEN/);
  });

  it('rejects a substituted candidate snapshot and a modified receipt', async () => {
    const chunk = {
      candidateId: 'c', packetKey: qualifiedRuntime.packetKey, sourceRef: 'src/é.ts',
      sourceRevision: qualifiedRuntime.sourceRevision ?? '', workspaceRevision: qualifiedRuntime.workspaceRevision,
      contentHash: 'hash', representationId: 'semantic_768', representationRevision: 'revision',
      candidateOrdinal: 0, score: 0.75, canonicalLineageStatus: 'QUALIFIED',
    };
    const receipt = buildGoProtoReceipt({
      toolCallId: 'call', runId: qualifiedRuntime.runId, workspaceId: qualifiedRuntime.workspaceId,
      workspaceRevision: qualifiedRuntime.workspaceRevision, packetKey: qualifiedRuntime.packetKey,
      packetRevision: qualifiedRuntime.packetRevision, sourceRevision: qualifiedRuntime.sourceRevision ?? '',
    }, true, 1, 'PASS', '', goCodebaseCandidateSnapshotChecksumV1([chunk]));
    const { verifyGoCodebasePassReceiptV1 } = await import('./go-retrieval-grpc-client.js');
    expect(() => verifyGoCodebasePassReceiptV1(receipt, [chunk], qualifiedRuntime)).not.toThrow();
    expect(() => verifyGoCodebasePassReceiptV1(receipt, [{ ...chunk, score: 0.5 }], qualifiedRuntime))
      .toThrow('ATLAS_GO_CANDIDATE_SNAPSHOT_MISMATCH');
    expect(() => verifyGoCodebasePassReceiptV1({ ...receipt, receiptChecksum: 'sha256:bad' }, [chunk], qualifiedRuntime))
      .toThrow('ATLAS_GO_CANDIDATE_SNAPSHOT_RECEIPT_MISMATCH');
  });

  it('refuses an ordinal-fenced request when the head changes during retrieval', async () => {
    const sha = (c: string) => 'sha256:' + c.repeat(64);
    const head = createWorkspaceHeadV1({ workspaceId: 'repo:fixture', baseSnapshotRevision: sha('a'), deltaRootChecksum: sha('b') });
    const map = materializeCandidateOrdinalMap({
      workspaceRevision: head.workspaceHeadRevision, candidateSnapshotRevision: 'snapshot:fixture', producerRevision: 'fixture:v1',
      candidates: [{ canonicalId: 'chunk:fixture', packetKey: 'packet:fixture', sourceRef: 'src/fixture.ts',
        treeNodeId: null, symbolVersionId: null, workspaceRevision: head.workspaceHeadRevision,
        sourceRevision: sha('c'), graphRevision: null, semanticRevision: null, degradedIdentity: false, evidenceRefs: [] }],
    });
    const context = { ordinalMapChecksum: map.ordinalMapChecksum, dagEpoch: 'dag:1', graphWatermark: 'graph:1' };
    const state = startOrdinalEpochReplayV1({ ordinalMap: map, head, ...context, eligibleOrdinals: [0] });
    const runtime = createAtlasRuntimeContext({ runId: 'run:fixture', threadId: 'thread:fixture', resourceId: 'resource:fixture',
      workspaceId: head.workspaceId, workspaceRevision: head.workspaceHeadRevision, packetKey: 'packet:fixture',
      packetRevision: 'revision:fixture', sourceRevision: sha('c') });
    let reads = 0;
    await expect(retrieveFromGo(runtime, 'fixture', {
      ordinalFence: { state, readAuthorizedCandidateIds: async () => ['chunk:fixture'], readCurrent: async () => ({
        ...context, workspaceId: head.workspaceId,
        workspaceHeadRevision: ++reads === 1 ? head.workspaceHeadRevision : sha('d'),
      }) },
    })).rejects.toThrow('ORDINAL_EPOCH_STALE');
    expect(reads).toBe(2);
  });

  it('narrows a fenced request to eligible sources and verifies the returned representation', async () => {
    const sha = (c: string) => 'sha256:' + c.repeat(64);
    const head = createWorkspaceHeadV1({ workspaceId: 'repo:fixture', baseSnapshotRevision: sha('a'), deltaRootChecksum: sha('b') });
    const map = materializeCandidateOrdinalMap({
      workspaceRevision: head.workspaceHeadRevision, candidateSnapshotRevision: 'snapshot:fixture', producerRevision: 'fixture:v1',
      candidates: [{ canonicalId: 'chunk:fixture', packetKey: 'packet:fixture', sourceRef: 'src/fixture.ts',
        treeNodeId: null, symbolVersionId: null, workspaceRevision: head.workspaceHeadRevision,
        sourceRevision: sha('c'), graphRevision: null, semanticRevision: 'rep:fixture',
        degradedIdentity: false, evidenceRefs: [], representationBindings: [{
          representationId: 'semantic_768', family: 'EMBEDDINGGEMMA_MRL', dimensions: 768,
          modelRevision: 'model:fixture', projectionKind: 'NONE', sourceRepresentationId: null,
          projectionRevision: null, normalized: true, available: true, availabilityReason: null,
        }] }],
    });
    const context = { ordinalMapChecksum: map.ordinalMapChecksum, dagEpoch: 'dag:1', graphWatermark: 'graph:1' };
    const state = startOrdinalEpochReplayV1({ ordinalMap: map, head, ...context, eligibleOrdinals: [0] });
    const runtime = createAtlasRuntimeContext({ runId: 'run:fixture', threadId: 'thread:fixture', resourceId: 'resource:fixture',
      workspaceId: head.workspaceId, workspaceRevision: head.workspaceHeadRevision, packetKey: 'packet:fixture',
      packetRevision: 'revision:fixture', sourceRevision: sha('c') });
    const result = await retrieveFromGo(runtime, 'ORDINAL_FIXTURE', { disableHttpFallback: true,
      ordinalFence: { state, readAuthorizedCandidateIds: async () => ['chunk:fixture'], readCurrent: async () => ({ ...context, workspaceId: head.workspaceId,
        workspaceHeadRevision: head.workspaceHeadRevision }) } });
    expect(lastRequest).toMatchObject({ sourceRefs: ['src/fixture.ts'], packetKeys: ['packet:fixture'],
      sourceRevisionByRef: { 'src/fixture.ts': sha('c') } });
    expect(result.evidence).toEqual([expect.objectContaining({ candidateId: 'chunk:fixture', candidateOrdinal: 0 })]);
    expect(result.ordinalReadFence).toMatchObject({ runId: 'run:fixture', ordinalMapChecksum: map.ordinalMapChecksum,
      workspaceHeadRevision: head.workspaceHeadRevision, dagEpoch: context.dagEpoch, outboxSequence: '0' });
    let authorizationReads = 0;
    await expect(retrieveFromGo(runtime, 'ORDINAL_FIXTURE', { disableHttpFallback: true,
      ordinalFence: { state, readAuthorizedCandidateIds: async () => ++authorizationReads === 1 ? ['chunk:fixture'] : [],
        readCurrent: async () => ({ ...context, workspaceId: head.workspaceId,
          workspaceHeadRevision: head.workspaceHeadRevision }) } })).rejects.toThrow('ATLAS_GO_ORDINAL_SCOPE_EMPTY_OR_TOO_LARGE');
    expect(authorizationReads).toBe(2);
  });

  it('enforces gRPC deadline expiration (DEADLINE_EXCEEDED) on slow calls', async () => {
    await expect(
      retrieveFromGo(qualifiedRuntime, 'SLOW_QUERY', {
        deadlineMs: 30,
        disableHttpFallback: true,
      }),
    ).rejects.toThrow(/DEADLINE_EXCEEDED|Deadline exceeded/i);
  });

  it('supports AbortSignal cancellation of an in-flight gRPC call', async () => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 25);
    await expect(
      retrieveFromGo(qualifiedRuntime, 'SLOW_QUERY', {
        signal: controller.signal,
        deadlineMs: 5000,
        disableHttpFallback: true,
      }),
    ).rejects.toThrow('ATLAS_GRPC_CALL_ABORTED');
  });

  it('normalizes Go REVIEW_REQUIRED receipt validationStatus to WARN instead of dropping the receipt', async () => {
    const res = await retrieveFromGo(qualifiedRuntime, 'REVIEW_REQUIRED_QUERY', {
      authToken: 'secret-operator-token',
      disableHttpFallback: true,
    });
    expect(res.evidence).toHaveLength(0);
    expect(res.receipt).toBeDefined();
    expect(res.receipt?.validationStatus).toBe('WARN');
    expect(res.receipt?.errorCode).toBe('SOURCE_BINDING_MISSING_OR_MISMATCH');
  });
});
