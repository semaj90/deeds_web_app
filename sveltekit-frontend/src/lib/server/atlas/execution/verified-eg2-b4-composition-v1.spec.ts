import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { materializeCandidateOrdinalMap } from '../features/canonical-candidate-v1.js';
import {
  admitCurrentCandidateFeatureSnapshotFromReadbackV1,
  admitCurrentCandidateFeatureSnapshotV1,
} from '../features/candidate-feature-snapshot-v1.js';
import {
  CANDIDATE_SCALAR_FEATURES,
  materializeCandidateFeatureColumnar,
} from '../features/candidate-feature-columnar-v1.js';
import { buildPreTokenizedLlamaCounterV1 } from '../context/pretokenized-llama-counter-v1.js';
import { mapImplementationPromptV1 } from '../prompt-mapper.js';
import { sourceRevisionOfBytes } from './topk-evidence-fetch-v1.js';
import { createFeatureSnapshotPortV1 } from './resolve-feature-snapshot-port-v1.js';
import { createRetrieveTopKInputPortV1 } from './retrieve-topk-input-port-v1.js';
import { createVerifiedEg2ContextServiceV1 } from './verified-eg2-context-ports-v1.js';
import { consumeVerifiedContextManifestV2V1 } from './verified-context-service-v1.js';

type AdmissionInput = Parameters<typeof admitCurrentCandidateFeatureSnapshotV1>[0];

const sourceRef = 'repo/src/example.ts';
const sourceText = 'export function findExample() { return true; }\n';
const sourceBytes = new TextEncoder().encode(sourceText);
const sourceRevision = sourceRevisionOfBytes(sourceBytes);
const workspaceRevision = `sha256:${'c'.repeat(64)}`;
const workspaceId = '11111111-1111-4111-8111-111111111111';
const modelRevision = 'embeddinggemma-fixture-v1';
const recipeRevision = 'embedding-recipe:fixture-v1';
const promptTemplateRevision = 'prompt-template:fixture-v1';
const instructionRevision = 'instruction:fixture-v1';
const query = 'find example function';
const queryDigest = createHash('sha256').update(query, 'utf8').digest('hex');
const request = { requestId: 'request:b4-composition-v1', query, topK: 1 };
const repRevisionSha = `sha256:${'9'.repeat(64)}`;

function makeQueryVector(): { vector: number[]; vectorDigest: string } {
  const vector = [1, ...Array<number>(767).fill(0)];
  const bytes = Buffer.alloc(768 * 4);
  vector.forEach((v, i) => bytes.writeFloatLE(v, i * 4));
  return { vector, vectorDigest: createHash('sha256').update(bytes).digest('hex') };
}

function makeFixtures() {
  const { vector, vectorDigest } = makeQueryVector();
  const ordinalMap = materializeCandidateOrdinalMap({
    candidates: [{
      canonicalId: 'canonical:example',
      packetKey: 'packet:example',
      sourceRef,
      treeNodeId: 'tree:example',
      symbolVersionId: 'symbol:example',
      workspaceRevision,
      sourceRevision,
      graphRevision: 'graph:fixture-v1',
      semanticRevision: repRevisionSha,
      degradedIdentity: false,
      evidenceRefs: ['evidence:example'],
      representationBindings: [{
        representationId: 'semantic_768_eg2_trt_rtx_v1',
        family: 'EMBEDDINGGEMMA_MRL',
        dimensions: 768,
        modelRevision,
        projectionKind: 'NONE',
        sourceRepresentationId: null,
        projectionRevision: null,
        normalized: true,
        available: true,
        availabilityReason: null,
      }],
    }],
    candidateSnapshotRevision: 'candidate-snapshot:fixture-v1',
    workspaceRevision,
    producerRevision: 'ordinal-map-fixture-v1',
  });

  const rows = ordinalMap.candidates.map((candidate, candidateOrdinal) => {
    const scalar: Record<string, number | null> = {};
    CANDIDATE_SCALAR_FEATURES.forEach((feature, index) => {
      scalar[feature] = feature.startsWith('crossEncoder') ? null : 0.2 + index / 100;
    });
    return {
      schema: 'atlas.candidate-feature-row.v1' as const,
      candidateOrdinal,
      canonicalId: candidate.canonicalId,
      packetKey: candidate.packetKey,
      sourceRef: candidate.sourceRef,
      treeNodeId: candidate.treeNodeId,
      symbolVersionId: candidate.symbolVersionId,
      workspaceRevision: candidate.workspaceRevision,
      sourceRevision: candidate.sourceRevision,
      graphRevision: candidate.graphRevision,
      semanticRevision: candidate.semanticRevision,
      featureRevision: 'feature:fixture-v1',
      ...scalar,
      crossEncoderAvailable: false,
      laneMask: ['semantic' as const],
      degradedIdentity: candidate.degradedIdentity,
      evidenceRefs: candidate.evidenceRefs,
      representationBindings: candidate.representationBindings,
    };
  });

  const admissionInput: AdmissionInput = {
    ordinalMap,
    rows,
    featureRevision: 'feature:fixture-v1',
    producerRevision: 'feature-fixture-v1',
    sourceRevisionSetChecksum: sourceRevision.slice(7),
    candidateSetChecksum: 'd'.repeat(64),
    sourceChunkCohortStatus: 'REVISION_QUALIFIED',
    semanticCohortStatus: 'ADMITTED',
    graphFeatureStatus: 'ADMITTED',
  };

  const representation = {
    representationId: 'semantic_768_eg2_trt_rtx_v1' as const,
    modelRevision,
    recipeRevision,
    queryDigest,
    vectorDigest,
    dimensions: 768 as const,
  };

  const artifact = `sha256:${'a'.repeat(64)}`;
  const docBytes = new Uint8Array(768 * 4);
  const view = new DataView(docBytes.buffer);
  view.setFloat32(0, 0.2, true);
  view.setFloat32(4, Math.sqrt(0.96), true);

  const chunks = ordinalMap.candidates.map((c) => ({
    canonicalChunkId: c.canonicalId,
    chunkRowId: `row:${c.canonicalId}`,
    packetKey: c.packetKey,
    sourceRef: c.sourceRef,
    sourceRevision: c.sourceRevision,
    workspaceRevision: c.workspaceRevision,
    representationRevision: repRevisionSha,
    contentHash: 'fixture',
    diskSha256Matched: true,
    sourceSpan: { unit: 'bytes' as const, start: 0, end: sourceBytes.length - 1 },
  }));

  const proofs = new Map(chunks.map((c) => [c.chunkRowId, {
    ...c,
    representationRevision: repRevisionSha,
    modelId: 'google/embeddinggemma-2' as const,
    modelRevision,
    modelArtifactSha256: artifact,
    tokenizerSha256: artifact,
    inputRecipeSha256: artifact,
    inputSha256: artifact,
    vectorSha256: `sha256:${createHash('sha256').update(docBytes).digest('hex')}`,
    vectorBytes: docBytes,
    executionReceiptSha256: artifact,
    receiptVerified: true as const,
  }]));

  return {
    vector,
    representation,
    ordinalMap,
    admissionInput,
    documents: {
      chunks,
      proofs,
      representationRevision: repRevisionSha,
      modelArtifactSha256: artifact,
      tokenizerSha256: artifact,
    },
  };
}

function mockLlamaFetch(modelId = 'ornith-1.5-9b'): typeof fetch {
  return vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const href = String(url);
    if (href.endsWith('/v1/models')) {
      return new Response(JSON.stringify({ data: [{ id: modelId }] }), { status: 200 });
    }
    if (href.endsWith('/tokenize')) {
      const parsed = JSON.parse(String(init?.body ?? '{}')) as { content?: string };
      const count = Math.max(1, (parsed.content ?? '').split(/\s+/).filter(Boolean).length);
      return new Response(JSON.stringify({ tokens: Array.from({ length: count }, (_, i) => i + 1) }), { status: 200 });
    }
    return new Response('not found', { status: 404 });
  }) as unknown as typeof fetch;
}

describe('B4 VerifiedContext all-adapters composition', () => {
  it('admits a full end-to-end request across all 6 adapters and hands off ContextManifestV2 once', async () => {
    const fx = makeFixtures();
    const prompt = mapImplementationPromptV1({
      phase: 'research',
      tokenBudget: 1024,
      templateRevision: promptTemplateRevision,
      instructionRevision,
    });
    const evidenceSliceText = new TextDecoder().decode(sourceBytes.subarray(0, sourceBytes.length - 1));
    const pretokenized = await buildPreTokenizedLlamaCounterV1({
      endpoint: 'http://127.0.0.1:8090',
      modelId: 'ornith-1.5-9b',
      texts: [prompt.system, prompt.instruction, evidenceSliceText, query],
      fetchImpl: mockLlamaFetch(),
    });

    const admitted = admitCurrentCandidateFeatureSnapshotV1(fx.admissionInput);
    expect(admitted.status).toBe('ADMITTED');
    const snapshot = admitted.snapshot!;
    const columnar = materializeCandidateFeatureColumnar({ snapshot, producerRevision: 'columnar-fixture-v1' });

    const service = createVerifiedEg2ContextServiceV1({
      ports: {
        environment: 'workstation',
        synthesisModelRevision: 'ornith-1.5-9b',
        resolveWorkspaceAuthority: async () => ({
          status: 'TRUSTED',
          workspaceRevision,
          source: 'OPERATOR_PIN',
          receiptCrossCheck: 'MATCHES_ADMISSION_RECEIPT',
          resolverRevision: 'atlas.trusted-workspace-resolver.v1',
        }),
        authorizeWorkspaceScope: async ({ actorId, authority }) => ({
          status: 'AUTHORIZED',
          actorId,
          workspaceId,
          workspaceRevision: authority.workspaceRevision,
          repositoryIds: ['repo:1'],
          allowedSourceRefs: [sourceRef],
          authorityRef: 'membership:fixture-v1',
        }),
        resolveFeatureSnapshot: createFeatureSnapshotPortV1({
          loadAdmissionInput: async () => fx.admissionInput,
          admit: async (inp) => admitCurrentCandidateFeatureSnapshotV1(inp),
        }),
        tokenizer: pretokenized.tokenizer,
        promptTemplateRevision,
        instructionRevision,
      },
      queryConfig: {
        environment: 'workstation',
        workerOrigin: 'http://127.0.0.1:8094',
        receiptBytes: new Uint8Array(),
        documentModelRevision: modelRevision,
      },
      resolveQuery: async () => ({ representation: fx.representation, vector: fx.vector }),
      retrieve: createRetrieveTopKInputPortV1({
        executeRetrieval: async () => ({
          requestId: request.requestId,
          queryDigest,
          queryRepresentationBinding: fx.representation,
          graphRevision: 'graph:fixture-v1',
          taxonomyRevision: 'taxonomy:fixture-v1',
          featureSchemaRevision: 'feature-schema:fixture-v1',
          evidenceRevision: 'evidence:fixture-v1',
          producerRevision: 'topk-fixture-v1',
          tokenBudget: 1024,
          retrievalPolicyRevision: 'retrieval-policy:fixture-v1',
          acePlaybookRevision: 'ace-playbook:fixture-v1',
          representationRevision: repRevisionSha,
          ordinalMap: fx.ordinalMap,
          columnar,
          snapshot,
          sourceFetchPort: {
            readBytes: (ref: string) => (ref === sourceRef ? sourceBytes : null),
            lookupSpan: () => ({ sourceRef, unit: 'bytes' as const, start: 0, end: sourceBytes.length - 1 }),
          },
          graphifyLifecycle: 'UNKNOWN' as const,
        }),
      }),
      readDocuments: async () => fx.documents,
    });

    const result = await service.execute('7', request);
    if (result.status !== 'ADMITTED') throw new Error(`EXPECTED_ADMITTED:${JSON.stringify(result)}`);
    expect(result.status).toBe('ADMITTED');
    expect(result.canonicalAuthority).toBe(false);
    expect(result.writesPerformed).toBe(false);

    const manifest = consumeVerifiedContextManifestV2V1(result);
    expect(manifest?.identityChecksum).toBe(result.contextManifestChecksum);
    expect(consumeVerifiedContextManifestV2V1(result)).toBeNull();
  });

  it('fails closed on missing pre-tokenized string, mismatched binding modelRevision, and blocked feature snapshot', async () => {
    const fx = makeFixtures();
    const admitted = admitCurrentCandidateFeatureSnapshotV1(fx.admissionInput);
    const snapshot = admitted.snapshot!;
    const columnar = materializeCandidateFeatureColumnar({ snapshot, producerRevision: 'columnar-fixture-v1' });

    const pretokenizedIncomplete = await buildPreTokenizedLlamaCounterV1({
      endpoint: 'http://127.0.0.1:8090',
      modelId: 'ornith-1.5-9b',
      texts: [query],
      fetchImpl: mockLlamaFetch(),
    });

    const buildService = (opts: {
      bindingModelRevision?: string;
      featureStatus?: AdmissionInput['graphFeatureStatus'];
      useLiveReadback?: boolean;
    }) => createVerifiedEg2ContextServiceV1({
      ports: {
        environment: 'workstation',
        synthesisModelRevision: 'ornith-1.5-9b',
        resolveWorkspaceAuthority: async () => ({
          status: 'TRUSTED',
          workspaceRevision,
          source: 'OPERATOR_PIN',
          receiptCrossCheck: 'MATCHES_ADMISSION_RECEIPT',
          resolverRevision: 'atlas.trusted-workspace-resolver.v1',
        }),
        authorizeWorkspaceScope: async ({ actorId, authority }) => ({
          status: 'AUTHORIZED',
          actorId,
          workspaceId,
          workspaceRevision: authority.workspaceRevision,
          repositoryIds: ['repo:1'],
          allowedSourceRefs: [sourceRef],
          authorityRef: 'membership:fixture-v1',
        }),
        resolveFeatureSnapshot: createFeatureSnapshotPortV1({
          loadAdmissionInput: async () => ({
            ...fx.admissionInput,
            ...(opts.featureStatus ? { graphFeatureStatus: opts.featureStatus } : {}),
          }),
          admit: opts.useLiveReadback
            ? admitCurrentCandidateFeatureSnapshotFromReadbackV1
            : async (inp) => admitCurrentCandidateFeatureSnapshotV1(inp),
        }),
        tokenizer: pretokenizedIncomplete.tokenizer,
        promptTemplateRevision,
        instructionRevision,
      },
      queryConfig: {
        environment: 'workstation',
        workerOrigin: 'http://127.0.0.1:8094',
        receiptBytes: new Uint8Array(),
        documentModelRevision: modelRevision,
      },
      resolveQuery: async () => ({ representation: fx.representation, vector: fx.vector }),
      retrieve: createRetrieveTopKInputPortV1({
        executeRetrieval: async () => ({
          requestId: request.requestId,
          queryDigest,
          queryRepresentationBinding: {
            ...fx.representation,
            ...(opts.bindingModelRevision ? { modelRevision: opts.bindingModelRevision } : {}),
          },
          graphRevision: 'graph:fixture-v1',
          taxonomyRevision: 'taxonomy:fixture-v1',
          featureSchemaRevision: 'feature-schema:fixture-v1',
          evidenceRevision: 'evidence:fixture-v1',
          producerRevision: 'topk-fixture-v1',
          tokenBudget: 1024,
          retrievalPolicyRevision: 'retrieval-policy:fixture-v1',
          acePlaybookRevision: 'ace-playbook:fixture-v1',
          representationRevision: repRevisionSha,
          ordinalMap: fx.ordinalMap,
          columnar,
          snapshot,
          sourceFetchPort: {
            readBytes: (ref: string) => (ref === sourceRef ? sourceBytes : null),
            lookupSpan: () => ({ sourceRef, unit: 'bytes' as const, start: 0, end: sourceBytes.length - 1 }),
          },
          graphifyLifecycle: 'UNKNOWN' as const,
        }),
      }),
      readDocuments: async () => fx.documents,
    });

    expect(await buildService({ bindingModelRevision: 'wrong-model' }).execute('7', request)).toMatchObject({
      status: 'REFUSED',
      refusalCode: 'SEARCH_RUNTIME_TOPK_UNAVAILABLE',
    });
    expect(await buildService({ featureStatus: 'BLOCKED_GRAPH' }).execute('7', request)).toMatchObject({
      status: 'REFUSED',
      refusalCode: 'FEATURE_SNAPSHOT_NOT_ADMITTED',
    });
    expect(await buildService({ useLiveReadback: true }).execute('7', request)).toMatchObject({
      status: 'REFUSED',
      refusalCode: 'FEATURE_SNAPSHOT_NOT_ADMITTED',
    });
    expect(await buildService({}).execute('7', request)).toMatchObject({
      status: 'REFUSED',
      refusalCode: 'PROMPT_PLAN_RENDER_FAILED',
    });
  });
});
