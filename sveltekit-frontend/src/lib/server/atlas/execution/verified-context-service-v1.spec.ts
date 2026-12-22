import { createHash } from 'node:crypto';
import { createVerifiedContextRuntimeV1 } from './verified-context-runtime-v1.js';
import { hydrateVerifiedContextPacketForGemmaV1 } from './verified-context-packet-hydrator-v1.js';
import { describe, expect, it, vi } from 'vitest';
import { materializeCandidateOrdinalMap } from '../features/canonical-candidate-v1.js';
import { admitCurrentCandidateFeatureSnapshotV1 } from '../features/candidate-feature-snapshot-v1.js';
import { materializeCandidateFeatureColumnar, CANDIDATE_SCALAR_FEATURES } from '../features/candidate-feature-columnar-v1.js';
import { sourceRevisionOfBytes } from './topk-evidence-fetch-v1.js';
import { compileRecommendationEvidenceBundleV1 } from '../recommendations/recommendation-evidence-bundle-v1.js';
import { createVerifiedContextServiceV1, type VerifiedContextServicePortsV1, verifyVerifiedContextMastraReadbackV1 } from './verified-context-service-v1.js';
import { createVerifiedEg2ContextServiceV1 } from './verified-eg2-context-ports-v1.js';
import { buildCandidateOrdinalBitsetSelectionV1 } from '../features/candidate-ordinal-bitset-selection-v1.js';

const sourceRef = 'repo/src/example.ts';
const sourceBytes = new TextEncoder().encode('export function findExample() { return true; }\n');
const sourceRevision = sourceRevisionOfBytes(sourceBytes);
const workspaceRevision = `sha256:${'c'.repeat(64)}`;
const workspaceId = '11111111-1111-4111-8111-111111111111';
const modelRevision = 'embeddinggemma-fixture-v1';
const query = 'find example function';
const queryDigest = createHash('sha256').update(query).digest('hex');

function fixtureDocuments(ordinalMap: ReturnType<typeof materializeCandidateOrdinalMap>) {
  const hash = (bytes: Uint8Array) => `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
  const artifact = `sha256:${'a'.repeat(64)}`;
  const chunks = ordinalMap.candidates.map(c => ({ canonicalChunkId: c.canonicalId, chunkRowId: 'row:' + c.canonicalId,
    packetKey: c.packetKey, sourceRef: c.sourceRef, sourceRevision: c.sourceRevision, workspaceRevision: c.workspaceRevision,
    representationRevision: c.semanticRevision, contentHash: 'fixture', diskSha256Matched: true,
    sourceSpan: { unit: 'bytes' as const, start: 0, end: sourceBytes.length - 1 } }));
  const proofs = new Map(chunks.map(c => {
    const bytes = new Uint8Array(768 * 4);
    const view = new DataView(bytes.buffer);
    view.setFloat32(0, 0.2, true);
    view.setFloat32(4, Math.sqrt(0.96), true);
    return [c.chunkRowId, { ...c, representationRevision: c.representationRevision!, modelId: 'google/embeddinggemma-2' as const,
      modelRevision, modelArtifactSha256: artifact, tokenizerSha256: artifact, inputRecipeSha256: artifact,
      inputSha256: artifact, vectorSha256: hash(bytes), vectorBytes: bytes, executionReceiptSha256: artifact, receiptVerified: true as const }];
  }));
  return { chunks, proofs, representationRevision: ordinalMap.candidates[0]!.semanticRevision!,
    modelArtifactSha256: artifact, tokenizerSha256: artifact };
}

function fixturePorts(overrides: Partial<VerifiedContextServicePortsV1> = {}): VerifiedContextServicePortsV1 {
  const ordinalMap = materializeCandidateOrdinalMap({
    candidates: [{
      canonicalId: 'canonical:example', packetKey: 'packet:example', sourceRef, treeNodeId: 'tree:example',
      symbolVersionId: 'symbol:example', workspaceRevision, sourceRevision, graphRevision: 'graph:fixture-v1',
      semanticRevision: 'semantic:fixture-v1', degradedIdentity: false, evidenceRefs: ['evidence:example'],
      representationBindings: [{ representationId: 'semantic_768_eg2_trt_rtx_v1', family: 'EMBEDDINGGEMMA_MRL', dimensions: 768,
        modelRevision, projectionKind: 'NONE', sourceRepresentationId: null, projectionRevision: null,
        normalized: true, available: true, availabilityReason: null }],
    }],
    candidateSnapshotRevision: 'candidate-snapshot:fixture-v1', workspaceRevision, producerRevision: 'ordinal-map-fixture-v1',
  });
  const rows = ordinalMap.candidates.map((candidate, candidateOrdinal) => {
    const scalar: Record<string, number | null> = {};
    CANDIDATE_SCALAR_FEATURES.forEach((feature, index) => { scalar[feature] = feature.startsWith('crossEncoder') ? null : 0.2 + index / 100; });
    return {
      schema: 'atlas.candidate-feature-row.v1' as const, candidateOrdinal, canonicalId: candidate.canonicalId,
      packetKey: candidate.packetKey, sourceRef: candidate.sourceRef, treeNodeId: candidate.treeNodeId,
      symbolVersionId: candidate.symbolVersionId, workspaceRevision: candidate.workspaceRevision,
      sourceRevision: candidate.sourceRevision, graphRevision: candidate.graphRevision,
      semanticRevision: candidate.semanticRevision, featureRevision: 'feature:fixture-v1', ...scalar,
      crossEncoderAvailable: false, laneMask: ['semantic' as const], degradedIdentity: candidate.degradedIdentity,
      evidenceRefs: candidate.evidenceRefs, representationBindings: candidate.representationBindings,
    };
  });
  const admission = admitCurrentCandidateFeatureSnapshotV1({
    ordinalMap, rows, featureRevision: 'feature:fixture-v1', producerRevision: 'feature-fixture-v1',
    sourceRevisionSetChecksum: sourceRevision.slice(7), candidateSetChecksum: 'd'.repeat(64),
    sourceChunkCohortStatus: 'REVISION_QUALIFIED', semanticCohortStatus: 'ADMITTED', graphFeatureStatus: 'ADMITTED',
  });
  const snapshot = admission.snapshot!;
  const columnar = materializeCandidateFeatureColumnar({ snapshot, producerRevision: 'columnar-fixture-v1' });
  const topkInput = {
    requestId: 'request:fixture-v1', queryDigest,
    queryRepresentationBinding: { representationId: 'semantic_768_eg2_trt_rtx_v1', modelRevision,
      recipeRevision: 'embedding-recipe:fixture-v1', queryDigest, vectorDigest: 'e'.repeat(64) },
    graphRevision: 'graph:fixture-v1', taxonomyRevision: 'taxonomy:fixture-v1',
    featureSchemaRevision: 'feature-schema:fixture-v1', evidenceRevision: 'evidence:fixture-v1', producerRevision: 'topk-fixture-v1',
    tokenBudget: 1024, retrievalPolicyRevision: 'retrieval-policy:fixture-v1', acePlaybookRevision: 'ace-playbook:fixture-v1',
    representationRevision: 'semantic:fixture-v1', ordinalMap, columnar, snapshot,
    sourceFetchPort: {
      readBytes: (ref: string) => ref === sourceRef ? sourceBytes : null,
      lookupSpan: () => ({ sourceRef, unit: 'bytes' as const, start: 0, end: sourceBytes.length - 1 }),
    },
    graphifyLifecycle: 'UNKNOWN' as const,
  };
  const base: VerifiedContextServicePortsV1 = {
    environment: 'workstation', synthesisModelRevision: 'gemma4:fixture',
    resolveWorkspaceAuthority: async () => ({ status: 'TRUSTED', workspaceRevision, source: 'OPERATOR_PIN', receiptCrossCheck: 'MATCHES_ADMISSION_RECEIPT', resolverRevision: 'atlas.trusted-workspace-resolver.v1' }),
    authorizeWorkspaceScope: async ({ actorId, authority }) => ({ status: 'AUTHORIZED', actorId, workspaceId, workspaceRevision: authority.workspaceRevision, repositoryIds: [`repo:user:${actorId}`], allowedSourceRefs: [sourceRef], authorityRef: 'membership:fixture-v1' }),
    resolveQueryRepresentation: async () => ({ representationId: 'semantic_768_eg2_trt_rtx_v1', modelRevision, recipeRevision: 'embedding-recipe:fixture-v1', queryDigest, vectorDigest: 'e'.repeat(64), dimensions: 768 }),
    retrieveTopKInput: async () => topkInput,
    resolveFeatureSnapshot: async () => ({ status: 'ADMITTED', admission }),
    tokenizer: { revision: 'tokenizer:fixture-v1', countTokens: (text) => Math.ceil(text.length / 4) },
    promptTemplateRevision: 'prompt-template:fixture-v1', instructionRevision: 'instruction:fixture-v1',
  };
  return { ...base, ...overrides };
}

const request = { requestId: 'request:fixture-v1', query, topK: 1 };

describe('verified context cancellation', () => {
  it('refuses an already cancelled request before consulting authority', async () => {
    const authority = vi.fn();
    const controller = new AbortController();
    controller.abort();
    const result = await createVerifiedContextServiceV1(fixturePorts({ resolveWorkspaceAuthority: authority }))
      .execute('7', request, controller.signal);
    expect(result).toMatchObject({ status: 'REFUSED', refusalCode: 'REQUEST_CANCELLED' });
    expect(authority).not.toHaveBeenCalled();
  });

  it('does not retrieve after cancellation during query encoding', async () => {
    const controller = new AbortController();
    const retrieve = vi.fn();
    const resolve = vi.fn(async ({ signal }: { signal?: AbortSignal }) => {
      expect(signal).toBe(controller.signal);
      controller.abort();
      throw new Error('aborted');
    });
    const result = await createVerifiedContextServiceV1(fixturePorts({
      resolveQueryRepresentation: resolve, retrieveTopKInput: retrieve,
    })).execute('7', request, controller.signal);
    expect(result).toMatchObject({ status: 'REFUSED', refusalCode: 'REQUEST_CANCELLED' });
    expect(retrieve).not.toHaveBeenCalled();
  });
});

describe('phase-aware Workstation context', () => {
  const taskRef = { logicalTaskKey: 'fixture:task', taskRevision: 'sha256:' + 'a'.repeat(64) };
  const readTask = async () => ({
    status: 'FOUND', task: { text: 'Check the example function', key: taskRef.logicalTaskKey, revision: taskRef.taskRevision, checkboxState: 'Open', sourceRef: 'openspec/tasks.md#L2' },
    identity: { logicalTaskKey: taskRef.logicalTaskKey, sourceFileSha256: taskRef.taskRevision, workboardSnapshotSha256: workspaceRevision },
  } as never);
  it('routes authorized providers through Top-K and binds the user query, task, model, template and phase', async () => {
    const { authorizeWorkspaceScope, resolveWorkspaceAuthority, ...providers } = fixturePorts({ readTask });
    const runtime = createVerifiedContextRuntimeV1(resolveWorkspaceAuthority, { authorizeWorkspaceScope, providers });
    const run = (phase: string) => runtime.execute('7', { ...request, workspaceId, implementation: { phase, taskRef } });
    const a = await run('implementation');
    const b = await run('verification');
    expect(a.status).toBe('ADMITTED');
    expect(b.status).toBe('ADMITTED');
    if (a.status !== 'ADMITTED' || b.status !== 'ADMITTED') throw new Error('FIXTURE_REFUSED');
    expect(a.contextManifestChecksum).not.toBe(b.contextManifestChecksum);
    expect(a.promptPlanChecksum).not.toBe(b.promptPlanChecksum);
    expect(a.receipt).toMatchObject({ phase: 'implementation', taskBinding: taskRef, modelRevision: 'gemma4:fixture', tokenBudget: 1024 });
    expect(a.promptPlan).toMatchObject({ segments: expect.arrayContaining([expect.objectContaining({ kind: 'USER_QUERY', contentChecksum: queryDigest })]) });
    expect(verifyVerifiedContextMastraReadbackV1(a).status).toBe('ADMITTED');
    expect(JSON.stringify(a)).not.toContain('export function findExample');
    expect(hydrateVerifiedContextPacketForGemmaV1(a, 'other question')).toMatchObject({ status: 'REFUSED' });
    expect(hydrateVerifiedContextPacketForGemmaV1(structuredClone(a), query)).toMatchObject({ status: 'REFUSED' });
    const hydrated = hydrateVerifiedContextPacketForGemmaV1(a, query);
    if ('result' in hydrated) throw new Error(hydrated.result.refusalCode);
    expect(hydrated.systemPrompt).not.toContain('export function findExample');
    expect(hydrated.userQuery).toContain('export function findExample');
    expect(hydrated.userQuery).toContain('Check the example function');
    expect(hydrated.userQuery.endsWith(query)).toBe(true);
    expect(hydrateVerifiedContextPacketForGemmaV1(a, query)).toMatchObject({ status: 'REFUSED' });
    const { readAcePreview, buildTaskPacketPreview } = await import('../../../../../../scripts/atlas/batch-queue-receipt-v1.mjs');
    const preview = await readAcePreview(JSON.parse(JSON.stringify(a)));
    const task = { ...taskRef, source: 'openspec/tasks.md', line: 2, taskKey: 'demo:2', blockHash: taskRef.taskRevision };
    const pins = { workboardSha256: workspaceRevision, sourceSha256: taskRef.taskRevision };
    expect(buildTaskPacketPreview(task, preview, pins).ok).toBe(true);
    expect(buildTaskPacketPreview({ ...task, logicalTaskKey: 'other' }, preview, pins).ok).toBe(false);
    expect(buildTaskPacketPreview(task, preview, { ...pins, sourceSha256: workspaceRevision }).ok).toBe(false);
    await expect(readAcePreview({ ...a, promptPlanChecksum: '0'.repeat(64) })).rejects.toThrow();
    expect(await run('grant-admin')).toMatchObject({ status: 'REFUSED', refusalCode: 'VERIFIED_CONTEXT_REQUEST_INVALID' });
  });
  it('refuses stale task identity before retrieving', async () => {
    const service = createVerifiedContextServiceV1(fixturePorts({ readTask, retrieveTopKInput: async () => null }));
    const result = await service.execute('7', { ...request, implementation: { phase: 'planning', taskRef: { ...taskRef, taskRevision: workspaceRevision } } });
    expect(result).toMatchObject({ status: 'REFUSED', firstFailingBoundary: 'OPENSPEC_TASK' });
  });
  it('rejects a foreign profile, unavailable tokenizer and contributions above the admitted budget', async () => {
    for (const override of [{ environment: 'legal_ai' as never }, ...[0, 350].map(n => ({ tokenizer: { revision: 'test', countTokens: () => n } }))]) {
      const result = await createVerifiedContextServiceV1(fixturePorts(override)).execute('7', request);
      expect(result.status).toBe('REFUSED');
    }
  });
});

describe('VerifiedContextServiceV1', () => {
  it('rejects substituted feature rows or packed values before admission and ranking', async () => {
    for (const mutate of [
      (input: Awaited<ReturnType<VerifiedContextServicePortsV1['retrieveTopKInput']>>) => {
        if (input) input.snapshot.rows[0]!.canonicalId = 'other-candidate';
      },
      (input: Awaited<ReturnType<VerifiedContextServicePortsV1['retrieveTopKInput']>>) => {
        if (input) input.columnar.featureValues[0] = 0.123;
      },
    ]) {
      const base = fixturePorts();
      const resolveFeatureSnapshot = vi.fn(base.resolveFeatureSnapshot);
      const service = createVerifiedContextServiceV1({ ...base, resolveFeatureSnapshot,
        retrieveTopKInput: async args => {
          const original = await base.retrieveTopKInput(args);
          if (!original) return null;
          const copy = { ...original, snapshot: structuredClone(original.snapshot), columnar: structuredClone(original.columnar) };
          mutate(copy);
          return copy;
        },
      });
      const result = await service.execute('7', request);
      expect(result.status).toBe('REFUSED');
      if (result.status === 'REFUSED') expect(result.refusalCode).toBe('FEATURE_INPUT_BINDING_INVALID');
      expect(resolveFeatureSnapshot).not.toHaveBeenCalled();
    }
  });
  it('keeps the validated feature input isolated across the asynchronous admission read', async () => {
    const base = fixturePorts();
    let returned: Awaited<ReturnType<VerifiedContextServicePortsV1['retrieveTopKInput']>> = null;
    const service = createVerifiedContextServiceV1({ ...base,
      retrieveTopKInput: async args => {
        const original = await base.retrieveTopKInput(args);
        returned = original ? { ...original, ordinalMap: structuredClone(original.ordinalMap),
          snapshot: structuredClone(original.snapshot), columnar: structuredClone(original.columnar) } : null;
        return returned;
      },
      resolveFeatureSnapshot: async args => {
        if (!returned) throw new Error('fixture required');
        returned.ordinalMap.candidates[0]!.canonicalId = 'changed-after-validation';
        returned.columnar.featureValues[0] = 0.123;
        returned.snapshot.rows[0]!.canonicalId = 'changed-after-validation';
        return base.resolveFeatureSnapshot(args);
      },
    });
    expect(await service.execute('7', request)).toMatchObject({ status: 'ADMITTED' });
  });
  it('rejects an admission whose snapshot content was changed without its checksum', async () => {
    const base = fixturePorts();
    const service = createVerifiedContextServiceV1({ ...base, resolveFeatureSnapshot: async args => {
      const result = await base.resolveFeatureSnapshot(args);
      if (result.status !== 'ADMITTED' || !result.admission.snapshot) return result;
      const admission = structuredClone(result.admission);
      admission.snapshot!.rows[0]!.semanticRelevance = 0.123;
      return { ...result, admission };
    } });
    expect(await service.execute('7', request)).toMatchObject({ status: 'REFUSED', refusalCode: 'FEATURE_SNAPSHOT_LINEAGE_MISMATCH' });
  });
  it.each(['ALLOW', 'DENY', 'STALE'] as const)('binds EG2 prefill eligibility to the candidate snapshot: %s', async mode => {
    const base = fixturePorts();
    const scope = await base.authorizeWorkspaceScope({ actorId: '7', request,
      authority: { status: 'TRUSTED', workspaceRevision, source: 'OPERATOR_PIN', receiptCrossCheck: 'MATCHES_ADMISSION_RECEIPT', resolverRevision: 'atlas.trusted-workspace-resolver.v1' } });
    if (scope.status !== 'AUTHORIZED') throw new Error('FIXTURE_SCOPE_REQUIRED');
    const representation = await base.resolveQueryRepresentation({ request, scope });
    if (!representation) throw new Error('FIXTURE_REPRESENTATION_REQUIRED');
    const vector = [1, ...Array(767).fill(0)];
    const bytes = Buffer.alloc(768 * 4);
    vector.forEach((v, i) => bytes.writeFloatLE(v, i * 4));
    representation.vectorDigest = createHash('sha256').update(bytes).digest('hex');
    const service = createVerifiedEg2ContextServiceV1({ ports: base,
      queryConfig: { environment: 'workstation', workerOrigin: 'http://127.0.0.1:8094', receiptBytes: new Uint8Array(), documentModelRevision: modelRevision },
      resolveQuery: async () => ({ representation, vector }),
      retrieve: async args => {
        const result = await base.retrieveTopKInput(args);
        return result && { ...result, queryRepresentationBinding: representation };
      },
      readDocuments: async ({ ordinalMap }) => fixtureDocuments(ordinalMap),
      resolvePrefillEligibility: async ({ search }) => {
        const mask = buildCandidateOrdinalBitsetSelectionV1({ ordinalMap: search.ordinalMap, selectedOrdinals: [0] });
        const authorized = mode === 'DENY' ? buildCandidateOrdinalBitsetSelectionV1({
          ordinalMap: search.ordinalMap, selectedOrdinals: [] }) : mode === 'STALE'
          ? { ...mask, manifest: { ...mask.manifest, ordinalMapChecksum: 'f'.repeat(64) } } : mask;
        return { qualified: mask, current: mask, authorized, requestedFilters: [], alternativeLanes: [] };
      },
    });
    const result = await service.execute('7', request);
    if (mode === 'ALLOW') expect(result.status).toBe('ADMITTED');
    else expect(result).toMatchObject({ status: 'REFUSED', refusalCode: 'SEARCH_RUNTIME_TOPK_UNAVAILABLE' });
  });
  it('uses independently verified document spans rather than a substituted retrieval span', async () => {
    const base = fixturePorts();
    const representation = await base.resolveQueryRepresentation({ request, scope: {
      status: 'AUTHORIZED', actorId: '7', workspaceId, workspaceRevision, repositoryIds: ['repo:1'],
      allowedSourceRefs: [sourceRef], authorityRef: 'membership:1' } });
    if (!representation) throw new Error('FIXTURE_REPRESENTATION_MISSING');
    const vector = [1, ...Array(767).fill(0)];
    const bytes = Buffer.alloc(768 * 4);
    vector.forEach((v, i) => bytes.writeFloatLE(v, i * 4));
    representation.vectorDigest = createHash('sha256').update(bytes).digest('hex');
    const substitutedSpan = vi.fn(() => ({ sourceRef, unit: 'bytes' as const, start: 7, end: 15 }));
    const service = createVerifiedEg2ContextServiceV1({ ports: base,
      queryConfig: { environment: 'workstation', workerOrigin: 'http://127.0.0.1:8094',
        receiptBytes: new Uint8Array(), documentModelRevision: modelRevision },
      resolveQuery: async () => ({ representation, vector }),
      retrieve: async args => {
        const input = await base.retrieveTopKInput(args);
        return input && { ...input, queryRepresentationBinding: representation,
          sourceFetchPort: { ...input.sourceFetchPort, lookupSpan: substitutedSpan } };
      },
      readDocuments: async ({ ordinalMap }) => fixtureDocuments(ordinalMap),
    });
    expect(await service.execute('7', request)).toMatchObject({ status: 'ADMITTED' });
    expect(substitutedSpan).not.toHaveBeenCalled();
  });
  it('passes the request-local query vector to the qualified retrieval producer', async () => {
    const base = fixturePorts();
    const representation = await base.resolveQueryRepresentation({ request, scope: {
      status: 'AUTHORIZED', actorId: '7', workspaceId, workspaceRevision, repositoryIds: ['repo:1'],
      allowedSourceRefs: [sourceRef], authorityRef: 'membership:1',
    } });
    if (!representation) throw new Error('fixture representation required');
    const vector = [1, ...Array(767).fill(0)];
    const bytes = Buffer.alloc(768 * 4);
    vector.forEach((v, i) => bytes.writeFloatLE(v, i * 4));
    representation.vectorDigest = createHash('sha256').update(bytes).digest('hex');
    const retrieve = vi.fn(async (args: Parameters<typeof base.retrieveTopKInput>[0] & { queryVector: readonly number[] }) =>
      {
        const result = await base.retrieveTopKInput(args);
        return result && { ...result, queryRepresentationBinding: representation };
      });
    const service = createVerifiedEg2ContextServiceV1({
      ports: base, queryConfig: { environment: 'workstation', workerOrigin: 'http://127.0.0.1:8094',
        receiptBytes: new Uint8Array(), documentModelRevision: modelRevision },
      resolveQuery: async () => ({ representation, vector }), retrieve,
      readDocuments: async ({ ordinalMap }) => fixtureDocuments(ordinalMap),
    });
    expect(await service.execute('7', request)).toMatchObject({ status: 'ADMITTED' });
    expect(retrieve).toHaveBeenCalledWith(expect.objectContaining({ queryVector: vector, queryRepresentation: representation,
      expectedQueryVectorSha256: `sha256:${representation.vectorDigest}` }));
  });
  it('isolates the qualified query vector and identity from retrieval mutation', async () => {
    const base = fixturePorts();
    const representation = await base.resolveQueryRepresentation({ request, scope: {
      status: 'AUTHORIZED', actorId: '7', workspaceId, workspaceRevision, repositoryIds: ['repo:1'],
      allowedSourceRefs: [sourceRef], authorityRef: 'membership:1',
    } });
    if (!representation) throw new Error('fixture representation required');
    const vector = [1, ...Array(767).fill(0)];
    const bytes = Buffer.alloc(768 * 4);
    vector.forEach((v, i) => bytes.writeFloatLE(v, i * 4));
    representation.vectorDigest = createHash('sha256').update(bytes).digest('hex');
    const service = createVerifiedEg2ContextServiceV1({ ports: base,
      queryConfig: { environment: 'workstation', workerOrigin: 'http://127.0.0.1:8094',
        receiptBytes: new Uint8Array(), documentModelRevision: modelRevision },
      resolveQuery: async () => ({ representation, vector }),
      retrieve: async args => {
        expect(args.queryVector).not.toBe(vector);
        expect(Reflect.set(args.queryVector, '0', 99)).toBe(false);
        expect(Reflect.set(args.queryRepresentation, 'vectorDigest', 'f'.repeat(64))).toBe(false);
        vector[0] = 42;
        representation.vectorDigest = 'f'.repeat(64);
        const result = await base.retrieveTopKInput(args);
        return result && { ...result, queryRepresentationBinding: args.queryRepresentation };
      },
      readDocuments: async ({ ordinalMap }) => fixtureDocuments(ordinalMap),
    });
    expect(await service.execute('7', request)).toMatchObject({ status: 'ADMITTED' });
  });
  it('rejects a digest-matching zero vector before retrieval', async () => {
    const base = fixturePorts();
    const representation = await base.resolveQueryRepresentation({ request, scope: {
      status: 'AUTHORIZED', actorId: '7', workspaceId, workspaceRevision, repositoryIds: ['repo:1'],
      allowedSourceRefs: [sourceRef], authorityRef: 'membership:1',
    } });
    if (!representation) throw new Error('fixture representation required');
    representation.vectorDigest = createHash('sha256').update(Buffer.alloc(768 * 4)).digest('hex');
    const retrieve = vi.fn(base.retrieveTopKInput);
    const service = createVerifiedEg2ContextServiceV1({ ports: base,
      queryConfig: { environment: 'workstation', workerOrigin: 'http://127.0.0.1:8094',
        receiptBytes: new Uint8Array(), documentModelRevision: modelRevision },
      resolveQuery: async () => ({ representation, vector: Array(768).fill(0) }), retrieve,
      readDocuments: async ({ ordinalMap }) => fixtureDocuments(ordinalMap),
    });
    expect(await service.execute('7', request)).toMatchObject({ status: 'REFUSED', refusalCode: 'QUERY_REPRESENTATION_INVALID' });
    expect(retrieve).not.toHaveBeenCalled();
  });
  it('rejects a query vector whose bytes do not match its receipt before retrieval', async () => {
    const base = fixturePorts();
    const representation = await base.resolveQueryRepresentation({ request, scope: {
      status: 'AUTHORIZED', actorId: '7', workspaceId, workspaceRevision, repositoryIds: ['repo:1'],
      allowedSourceRefs: [sourceRef], authorityRef: 'membership:1',
    } });
    if (!representation) throw new Error('fixture representation required');
    const retrieve = vi.fn(base.retrieveTopKInput);
    const service = createVerifiedEg2ContextServiceV1({
      ports: base, queryConfig: { environment: 'workstation', workerOrigin: 'http://127.0.0.1:8094',
        receiptBytes: new Uint8Array(), documentModelRevision: modelRevision },
      resolveQuery: async () => ({ representation, vector: Array(768).fill(0) }), retrieve,
      readDocuments: async ({ ordinalMap }) => fixtureDocuments(ordinalMap),
    });
    expect(await service.execute('7', request)).toMatchObject({ status: 'REFUSED', refusalCode: 'QUERY_REPRESENTATION_INVALID' });
    expect(retrieve).not.toHaveBeenCalled();
  });
  it('rejects a claimed semantic score when the canonical document bytes disagree', async () => {
    const base = fixturePorts();
    const representation = await base.resolveQueryRepresentation({ request, scope: {
      status: 'AUTHORIZED', actorId: '7', workspaceId, workspaceRevision, repositoryIds: ['repo:1'],
      allowedSourceRefs: [sourceRef], authorityRef: 'membership:1',
    } });
    if (!representation) throw new Error('fixture representation required');
    const vector = [1, ...Array(767).fill(0)];
    const bytes = Buffer.alloc(768 * 4);
    vector.forEach((v, i) => bytes.writeFloatLE(v, i * 4));
    representation.vectorDigest = createHash('sha256').update(bytes).digest('hex');
    const service = createVerifiedEg2ContextServiceV1({ ports: base,
      queryConfig: { environment: 'workstation', workerOrigin: 'http://127.0.0.1:8094', receiptBytes: new Uint8Array(), documentModelRevision: modelRevision },
      resolveQuery: async () => ({ representation, vector }),
      retrieve: async args => {
        const result = await base.retrieveTopKInput(args);
        if (!result) return null;
        result.snapshot.rows[0]!.semanticRelevance = 0.9;
        return { ...result, queryRepresentationBinding: representation };
      },
      readDocuments: async ({ ordinalMap }) => fixtureDocuments(ordinalMap),
    });
    expect(await service.execute('7', request)).toMatchObject({ status: 'REFUSED', refusalCode: 'SEARCH_RUNTIME_TOPK_UNAVAILABLE' });
  });
  it('refuses feature rows without the exact query-vector binding', async () => {
    const base = fixturePorts();
    for (const vectorDigest of [null, 'f'.repeat(64)]) {
      const service = createVerifiedContextServiceV1({ ...base, retrieveTopKInput: async args => {
        const input = await base.retrieveTopKInput(args);
        if (!input) return null;
        return { ...input, queryRepresentationBinding: vectorDigest && input.queryRepresentationBinding
          ? { ...input.queryRepresentationBinding, vectorDigest } : undefined };
      } });
      expect(await service.execute('7', request)).toMatchObject({
        status: 'REFUSED', refusalCode: 'QUERY_FEATURE_BINDING_MISMATCH',
      });
    }
  });
  it('refuses evidence when workspace authority changes before handoff', async () => {
    const base = fixturePorts();
    let reads = 0;
    const ports = fixturePorts({ resolveWorkspaceAuthority: async () => {
      const authority = await base.resolveWorkspaceAuthority!();
      return ++reads === 1 || authority.status !== 'TRUSTED' ? authority : { ...authority, workspaceRevision: `sha256:${'f'.repeat(64)}` };
    } });
    expect(await createVerifiedContextServiceV1(ports).execute('7', request))
      .toMatchObject({ status: 'REFUSED', refusalCode: 'WORKSPACE_AUTHORITY_CHANGED', firstFailingBoundary: 'WORKSPACE_AUTHORITY' });
  });

  it('refuses context if a grant is revoked or narrowed during retrieval', async () => {
    const base = fixturePorts();
    for (const change of ['revoke', 'narrow', 'unavailable'] as const) {
      let calls = 0;
      const ports = fixturePorts({ authorizeWorkspaceScope: async (args) => {
        if (++calls === 1) return base.authorizeWorkspaceScope(args);
        if (change === 'revoke') return { status: 'BLOCKED', reason: 'REVOKED' };
        if (change === 'unavailable') throw new Error('grant reader unavailable');
        const scope = await base.authorizeWorkspaceScope(args);
        return scope.status === 'AUTHORIZED' ? { ...scope, allowedSourceRefs: [...scope.allowedSourceRefs, 'other.ts'] } : scope;
      } });
      const result = await createVerifiedContextServiceV1(ports).execute('7', request);
      expect(result).toMatchObject({ status: 'REFUSED', firstFailingBoundary: 'WORKSPACE_AUTHORIZATION',
        refusalCode: change === 'unavailable' ? 'WORKSPACE_GRANT_READBACK_UNAVAILABLE' : 'WORKSPACE_GRANT_CHANGED' });
      expect(calls).toBe(2);
    }
  });

  it('refuses changed repository/source pairs even when the flattened scope is unchanged', async () => {
    const base = fixturePorts();
    let reads = 0;
    const result = await createVerifiedContextServiceV1(fixturePorts({ authorizeWorkspaceScope: async (args) => {
      const scope = await base.authorizeWorkspaceScope(args);
      if (scope.status !== 'AUTHORIZED') return scope;
      const swapped = ++reads > 1;
      return { ...scope, repositoryIds: ['repo:1', 'repo:2'], allowedSourceRefs: [sourceRef, 'other.ts'],
        repositorySourceBindings: [
          { repositoryId: 'repo:1', sourceRef: swapped ? 'other.ts' : sourceRef },
          { repositoryId: 'repo:2', sourceRef: swapped ? sourceRef : 'other.ts' },
        ] };
    } })).execute('7', request);
    expect(result).toMatchObject({ status: 'REFUSED', refusalCode: 'WORKSPACE_GRANT_CHANGED' });
  });

  it('returns explicit refusal when authority is unavailable', async () => {
    const ports = fixturePorts({ resolveWorkspaceAuthority: async () => ({ status: 'UNAVAILABLE', workspaceRevision: null, reason: 'NO_OPERATOR_PIN', resolverRevision: 'atlas.trusted-workspace-resolver.v1' }) });
    const result = await createVerifiedContextServiceV1(ports).execute('7', request);
    expect(result).toMatchObject({ status: 'REFUSED', refusalCode: 'TRUSTED_WORKSPACE_AUTHORITY_UNAVAILABLE', firstFailingBoundary: 'WORKSPACE_AUTHORITY', canonicalAuthority: false, writesPerformed: false });
  });

  it('rejects an authorized-scope revision mismatch', async () => {
    const result = await createVerifiedContextServiceV1(fixturePorts({ authorizeWorkspaceScope: async () => ({ status: 'AUTHORIZED', actorId: '7', workspaceId, workspaceRevision: 'sha256:wrong', repositoryIds: ['repo:1'], allowedSourceRefs: [sourceRef], authorityRef: 'membership:1' }) })).execute('7', request);
    expect(result).toMatchObject({ status: 'REFUSED', refusalCode: 'WORKSPACE_SCOPE_REVISION_MISMATCH', firstFailingBoundary: 'AUTHORIZED_SOURCE_SCOPE' });
  });

  it('rejects a workspace scope returned for a different authenticated actor', async () => {
    const result = await createVerifiedContextServiceV1(fixturePorts({ authorizeWorkspaceScope: async ({ authority }) => ({
      status: 'AUTHORIZED', actorId: '8', workspaceId, workspaceRevision: authority.workspaceRevision,
      repositoryIds: ['repo:1'], allowedSourceRefs: [sourceRef], authorityRef: 'membership:1',
    }) })).execute('7', request);
    expect(result).toMatchObject({ status: 'REFUSED', refusalCode: 'WORKSPACE_SCOPE_ACTOR_MISMATCH', firstFailingBoundary: 'AUTHORIZED_SOURCE_SCOPE' });
  });

  it('rejects empty, duplicate, or malformed authorized source scopes', async () => {
    const baseScope = {
      status: 'AUTHORIZED' as const, actorId: '7', workspaceId, workspaceRevision,
      repositoryIds: ['repo:1'], allowedSourceRefs: [sourceRef], authorityRef: 'membership:1',
    };
    for (const invalidScope of [
      { ...baseScope, allowedSourceRefs: [] },
      { ...baseScope, allowedSourceRefs: [sourceRef, sourceRef] },
      { ...baseScope, workspaceId: 'not-a-uuid' },
    ]) {
      const result = await createVerifiedContextServiceV1(fixturePorts({ authorizeWorkspaceScope: async () => invalidScope as never })).execute('7', request);
      expect(result).toMatchObject({ status: 'REFUSED', refusalCode: 'AUTHORIZED_SOURCE_SCOPE_INVALID', firstFailingBoundary: 'AUTHORIZED_SOURCE_SCOPE' });
    }
  });

  it('rejects a missing or corrupt ordinal map', async () => {
    const base = fixturePorts();
    const result = await createVerifiedContextServiceV1({ ...base, retrieveTopKInput: async (args) => {
      const input = await base.retrieveTopKInput(args);
      return input ? { ...input, ordinalMap: null as never } : null;
    } }).execute('7', request);
    expect(result).toMatchObject({ status: 'REFUSED', refusalCode: 'ORDINAL_MAP_INVALID', firstFailingBoundary: 'ORDINAL_MAP' });
  });

  it('rejects a stale source byte revision before context assembly', async () => {
    const ports = fixturePorts({ retrieveTopKInput: async () => {
    const base = await fixturePorts().retrieveTopKInput({ request,
      queryRepresentation: { representationId: 'semantic_768_eg2_trt_rtx_v1', modelRevision,
        recipeRevision: 'embedding-recipe:fixture-v1', queryDigest, vectorDigest: 'e'.repeat(64), dimensions: 768 },
      scope: { status: 'AUTHORIZED', actorId: '7', workspaceId, workspaceRevision, repositoryIds: ['repo:1'], allowedSourceRefs: [sourceRef], authorityRef: 'membership:1' } });
      return base ? { ...base, sourceFetchPort: { ...base.sourceFetchPort, readBytes: () => new TextEncoder().encode('stale') } } : null;
    } });
    const result = await createVerifiedContextServiceV1(ports).execute('7', request);
    expect(result).toMatchObject({ status: 'REFUSED', refusalCode: 'SOURCE_BYTE_SPAN_NOT_VERIFIED', firstFailingBoundary: 'SOURCE_EVIDENCE' });
  });

  it('rejects query-representation recipe mismatch', async () => {
    const result = await createVerifiedContextServiceV1(fixturePorts({ resolveQueryRepresentation: async () => ({ representationId: 'semantic_768_eg2_trt_rtx_v1', modelRevision: 'wrong-model', recipeRevision: 'wrong-recipe', queryDigest, vectorDigest: 'e'.repeat(64), dimensions: 768 }) })).execute('7', request);
    expect(result).toMatchObject({ status: 'REFUSED', refusalCode: 'QUERY_FEATURE_BINDING_MISMATCH', firstFailingBoundary: 'QUERY_REPRESENTATION' });
  });

  it('refuses READBACK_MATCH_NOT_ADMITTED feature snapshots for synthesis', async () => {
    const result = await createVerifiedContextServiceV1(fixturePorts({ resolveFeatureSnapshot: async () => ({ status: 'READBACK_MATCH_NOT_ADMITTED', reason: 'READBACK_ONLY' }) })).execute('7', request);
    expect(result).toMatchObject({ status: 'REFUSED', refusalCode: 'FEATURE_SNAPSHOT_READBACK_NOT_ADMITTED', firstFailingBoundary: 'FEATURE_SNAPSHOT' });
  });

  it('rejects invalid Top-K execution receipts', async () => {
    const { executeSearchRuntimeTopKV1 } = await import('./search-runtime-topk-caller-v1.js');
    const result = await createVerifiedContextServiceV1(fixturePorts({ executeTopK: (input) => {
      const valid = executeSearchRuntimeTopKV1(input);
      return { ...valid, verification: { ...valid.verification, status: 'VERIFIED_FAIL' } } as typeof valid;
    } })).execute('7', request);
    expect(result).toMatchObject({ status: 'REFUSED', refusalCode: 'TOPK_RECEIPT_INVALID', firstFailingBoundary: 'TOPK_RECEIPT' });
  });

  async function bundleForFixture(overrides: Record<string, unknown> = {}) {
    const { executeSearchRuntimeTopKV1 } = await import('./search-runtime-topk-caller-v1.js');
    let captured: Parameters<typeof executeSearchRuntimeTopKV1>[0] | undefined;
    await createVerifiedContextServiceV1(fixturePorts({ executeTopK: (input) => { captured = input; return executeSearchRuntimeTopKV1(input); } })).execute('7', request);
    if (!captured) throw new Error('FIXTURE_INPUT_NOT_CAPTURED');
    return compileRecommendationEvidenceBundleV1({
      schema: 'atlas.recommendation-evidence-bundle.v1', requestId: request.requestId, subjectRef: sourceRef,
      workspaceRevision, sourceRevision, graphRevision: 'graph:fixture-v1', representationId: 'semantic_768_eg2_trt_rtx_v1',
      representationRevision: 'semantic:fixture-v1', semanticChecksum: 'a'.repeat(64),
      ordinalMapChecksum: captured.ordinalMap.ordinalMapChecksum, candidateOrdinals: [0], sample: null, graph: [], knn: null,
      domain: [], okfSchemaRevision: 'okf-r1', okfFeatureIds: ['domain.fit'],
      parameters: { topK: 1, graphHops: 0, sampleRank: 0, synthesisBudgetTokens: 128 },
      canonicalWritesAllowed: false, retrievalVoteAdded: false, identityAuthority: false, ...overrides,
    } as never);
  }

  it('refuses a same-width legacy recommendation on an EG2 map', async () => {
    const bundle = await bundleForFixture({ representationId: 'semantic_768' });
    const result = await createVerifiedContextServiceV1(fixturePorts()).execute('7', { ...request, recommendationEvidence: bundle });
    expect(result).toMatchObject({ status: 'REFUSED', refusalCode: 'RECOMMENDATION_EVIDENCE_REJECTED' });
  });

  it('admits a request that carries a matching recommendation evidence bundle', async () => {
    const bundle = await bundleForFixture();
    const result = await createVerifiedContextServiceV1(fixturePorts()).execute('7', { ...request, recommendationEvidence: bundle });
    expect(result.status).toBe('ADMITTED');
    if (result.status !== 'ADMITTED') throw new Error('FIXTURE_NOT_ADMITTED');
    const receipt = result.receipt as {
      retrievalExecutionId: string;
      recommendationBinding?: {
        schema: string;
        topKExecutionId: string;
        bundleChecksum: string;
        coveredOrdinals: number[];
      };
    };
    expect(receipt.recommendationBinding).toBeDefined();
    expect(receipt.recommendationBinding?.schema).toBe('atlas.verified-context-recommendation-attachment.v1');
    expect(receipt.recommendationBinding?.topKExecutionId).toBe(receipt.retrievalExecutionId);
    expect(receipt.recommendationBinding?.bundleChecksum).toBe(bundle.bundleChecksum);
    expect(receipt.recommendationBinding?.coveredOrdinals).toEqual([0]);

    const mastraReadback = verifyVerifiedContextMastraReadbackV1(result);
    expect(mastraReadback.status).toBe('ADMITTED');
  });

  it('rejects a recommendation binding attachment with mismatched topKExecutionId during readback', async () => {
    const bundle = await bundleForFixture();
    const result = await createVerifiedContextServiceV1(fixturePorts()).execute('7', { ...request, recommendationEvidence: bundle });
    if (result.status !== 'ADMITTED') throw new Error('FIXTURE_NOT_ADMITTED');
    const { canonicalSha256V1 } = await import('../prefill/canonical-hash-v1.js');
    const tamperedReceipt: Record<string, unknown> = {
      ...(result.receipt as Record<string, unknown>),
      recommendationBinding: {
        ...((result.receipt as Record<string, unknown>).recommendationBinding as Record<string, unknown>),
        topKExecutionId: 'topk:forged',
      },
    };
    delete tamperedReceipt.receiptChecksum;
    const tampered = {
      ...result,
      receipt: {
        ...tamperedReceipt,
        receiptChecksum: canonicalSha256V1(tamperedReceipt),
      },
    };
    expect(verifyVerifiedContextMastraReadbackV1(tampered)).toMatchObject({
      status: 'REFUSED',
      refusalCode: 'VERIFIED_CONTEXT_RECEIPT_BINDING_MISMATCH',
      firstFailingBoundary: 'MASTRA_READBACK',
    });
  });

  it('refuses a recommendation bundle bound to a different request, with an explainable reason', async () => {
    const bundle = await bundleForFixture({ requestId: 'request:someone-else' });
    const result = await createVerifiedContextServiceV1(fixturePorts()).execute('7', { ...request, recommendationEvidence: bundle });
    expect(result).toMatchObject({ status: 'REFUSED', refusalCode: 'RECOMMENDATION_EVIDENCE_REJECTED', firstFailingBoundary: 'RECOMMENDATION_BINDING' });
    expect(JSON.stringify(result)).toContain('RECOMMENDATION_BINDING_REQUEST_MISMATCH');
  });

  it('refuses a malformed recommendation bundle without leaking its contents', async () => {
    const result = await createVerifiedContextServiceV1(fixturePorts()).execute('7', { ...request, recommendationEvidence: { not: 'a bundle', secret: 'do-not-echo' } });
    expect(result).toMatchObject({ status: 'REFUSED', refusalCode: 'RECOMMENDATION_EVIDENCE_REJECTED' });
    expect(JSON.stringify(result)).toContain('BUNDLE_SCHEMA_INVALID');
    expect(JSON.stringify(result)).not.toContain('do-not-echo');
  });

  it('rejects a manifest whose identity checksum cannot be verified', async () => {
    const { executeSearchRuntimeTopKV1 } = await import('./search-runtime-topk-caller-v1.js');
    const result = await createVerifiedContextServiceV1(fixturePorts({ executeTopK: (input) => {
      const valid = executeSearchRuntimeTopKV1(input);
      return { ...valid, contextManifestAdmission: { ...valid.contextManifestAdmission, admission: { ...valid.contextManifestAdmission.admission!, manifest: { ...valid.contextManifestAdmission.admission!.manifest, identityChecksum: '0'.repeat(64) } } } } as typeof valid;
    } })).execute('7', request);
    expect(result).toMatchObject({ status: 'REFUSED', refusalCode: 'PROMPT_PLAN_RENDER_FAILED', firstFailingBoundary: 'PROMPT_PLAN' });
  });

  it('returns only the immutable context reference, verified checksums, and rendered plan for a fully admitted fixture', async () => {
    const result = await createVerifiedContextServiceV1(fixturePorts()).execute('7', request);
    expect(result.status).toBe('ADMITTED');
    if (result.status !== 'ADMITTED') throw new Error('FIXTURE_NOT_ADMITTED');
    expect(result).toMatchObject({
      schema: 'atlas.verified-context-result.v1', requestId: 'request:fixture-v1',
      contextPacketRef: `verified-context:sha256:${result.contextPacketDigest}`,
      canonicalAuthority: false, writesPerformed: false,
    });
    expect(result.contextPacketDigest).toMatch(/^[a-f0-9]{64}$/);
    expect(result.contextManifestChecksum).toMatch(/^[a-f0-9]{64}$/);
    expect(result.promptPlanChecksum).toMatch(/^[a-f0-9]{64}$/);
    expect((result.promptPlan as { segments: Array<{ kind: string; evidenceRefs: string[] }> }).segments.map((segment) => segment.kind)).toEqual(['SYSTEM', 'INSTRUCTION', 'EVIDENCE', 'USER_QUERY']);
    expect(JSON.stringify(result)).not.toContain('sourceBytes');
    expect((result.receipt as { receiptChecksum: string }).receiptChecksum).toMatch(/^[a-f0-9]{64}$/);
    const mastraReadback = verifyVerifiedContextMastraReadbackV1(result);
    expect(mastraReadback.status).toBe('ADMITTED');
    if (mastraReadback.status !== 'ADMITTED') throw new Error('MASTRA_READBACK_FIXTURE_BLOCKED');
    expect((mastraReadback.receipt as { mastraReadback: { status: string }; receiptChecksum: string }).mastraReadback.status).toBe('PROMPT_PLAN_DIGEST_MATCH');
    expect((mastraReadback.receipt as { receiptChecksum: string }).receiptChecksum).not.toBe((result.receipt as { receiptChecksum: string }).receiptChecksum);
  });

  it('refuses to re-sign a tampered receipt during Mastra readback', async () => {
    const result = await createVerifiedContextServiceV1(fixturePorts()).execute('7', request);
    if (result.status !== 'ADMITTED') throw new Error('FIXTURE_NOT_ADMITTED');
    const tampered = {
      ...result,
      receipt: { ...(result.receipt as Record<string, unknown>), featureRevision: 'feature:tampered' },
    };

    expect(verifyVerifiedContextMastraReadbackV1(tampered)).toMatchObject({
      status: 'REFUSED',
      refusalCode: 'VERIFIED_CONTEXT_RECEIPT_CHECKSUM_MISMATCH',
      firstFailingBoundary: 'MASTRA_READBACK',
    });
  });

  it('rejects receipt fields that do not bind back to the returned packet', async () => {
    const result = await createVerifiedContextServiceV1(fixturePorts()).execute('7', request);
    if (result.status !== 'ADMITTED') throw new Error('FIXTURE_NOT_ADMITTED');
    const tampered = { ...result, contextPacketDigest: 'f'.repeat(64) };

    expect(verifyVerifiedContextMastraReadbackV1(tampered)).toMatchObject({
      status: 'REFUSED',
      refusalCode: 'VERIFIED_CONTEXT_RECEIPT_BINDING_MISMATCH',
      firstFailingBoundary: 'MASTRA_READBACK',
    });
  });
});
