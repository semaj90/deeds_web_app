import { describe, expect, it } from 'vitest';
import { buildCanonicalPacketHashV1, canonicalSha256V1 } from './canonical-hash-v1.js';
import { buildOrdinalRegistryV1 } from './ordinal-registry-v1.js';
import { buildPromptPlanV1 } from './prompt-plan-v1.js';
import { buildPrefillDagExecutionReceiptV1, buildPrefillDerivedFeatureReceiptV1, verifyPrefillDagExecutionReceiptV1 } from './prefill-contracts-v1.js';
import {
  buildPrefillArtifactIdentityV1,
  comparePrefillTokenPrefixesV1,
  buildContextPrefixIdentityFromPrefillContentV1,
  buildPrefillContentIdentityV1,
  buildPrefillDecodePhaseReceiptV1,
  buildPrefillReceiptV1,
} from './prefill-contracts-v1.js';
import { buildContextPrefixIdentityV1, buildContextPrefixReuseObservationV1 } from './context-prefix-identity-v1.js';

const H = (value: string) => canonicalSha256V1(value);

describe('CanonicalPacketHashV1', () => {
  it('normalizes set order without changing ordered sequence semantics', () => {
    const first = buildCanonicalPacketHashV1({
      schemaVersion: 'packet.v1',
      canonicalId: 'c1',
      packetKey: 'p1',
      setIds: ['b', 'a', 'a'],
      orderedIds: ['x', 'y'],
      normalizedText: { label: 'Cafe\u0301' },
      sourceRevisions: ['r2', 'r1'],
    });
    const second = buildCanonicalPacketHashV1({
      schemaVersion: 'packet.v1',
      canonicalId: 'c1',
      packetKey: 'p1',
      setIds: ['a', 'b'],
      orderedIds: ['x', 'y'],
      normalizedText: { label: 'Café' },
      sourceRevisions: ['r1', 'r2'],
    });
    const reordered = buildCanonicalPacketHashV1({
      schemaVersion: 'packet.v1',
      canonicalId: 'c1',
      packetKey: 'p1',
      setIds: ['a', 'b'],
      orderedIds: ['y', 'x'],
      normalizedText: { label: 'Café' },
      sourceRevisions: ['r1', 'r2'],
    });

    expect(first.hash).toBe(second.hash);
    expect(reordered.hash).not.toBe(first.hash);
  });
});

describe('OrdinalRegistryV1', () => {
  it('keeps ordinals snapshot-local and rejects duplicate tensor rows', () => {
    const base = {
      registryRevision: 'ord:r1',
      workspaceRevision: 'ws:r1',
      sourceRevisionSetHash: H('sources'),
      graphRevision: 'graph:r1',
      representationRevision: 'semantic:r1',
    };

    const registry = buildOrdinalRegistryV1({
      ...base,
      entries: [
        { canonicalId: 'b', packetKey: 'pb', symbolVersionId: null, treeNodeId: null, semanticOrdinal: 1, graphOrdinal: 2, tensorRow: 1 },
        { canonicalId: 'a', packetKey: 'pa', symbolVersionId: 's1', treeNodeId: 't1', semanticOrdinal: 0, graphOrdinal: 1, tensorRow: 0 },
      ],
    });

    expect(registry.entries.map((entry) => entry.canonicalId)).toEqual(['a', 'b']);
    expect(() => buildOrdinalRegistryV1({
      ...base,
      entries: [
        { canonicalId: 'a', packetKey: 'pa', symbolVersionId: null, treeNodeId: null, semanticOrdinal: 0, graphOrdinal: 0, tensorRow: 0 },
        { canonicalId: 'b', packetKey: 'pb', symbolVersionId: null, treeNodeId: null, semanticOrdinal: 1, graphOrdinal: 1, tensorRow: 0 },
      ],
    })).toThrow(/duplicate tensorRow/);
  });
});

describe('compiled prefill identity', () => {
  it('records prefill and decode as separate model-owned ephemeral phases', () => {
    const base = {
      requestId: 'request:phase-1',
      contentIdentityChecksum: 'a'.repeat(64),
      modelRevision: 'model:v1',
      outputChecksum: 'b'.repeat(64),
      stateOwnership: 'MODEL_EPHEMERAL' as const,
      canonicalAuthority: false as const,
      writesPerformed: false as const,
      producerRevision: 'producer:v1',
    };
    const prefill = buildPrefillDecodePhaseReceiptV1({ ...base, phase: 'PREFILL' });
    const decode = buildPrefillDecodePhaseReceiptV1({ ...base, phase: 'DECODE', outputChecksum: 'c'.repeat(64) });
    expect(prefill.phase).toBe('PREFILL');
    expect(decode.phase).toBe('DECODE');
    expect(prefill.contentIdentityChecksum).toBe(decode.contentIdentityChecksum);
    expect(prefill).not.toHaveProperty('kv');
    expect(decode).not.toHaveProperty('recurrentState');
  });
  it('separates logical content identity from physical KV artifact identity', () => {
    const manifest = H('manifest');
    const plan = buildPromptPlanV1({
      requestId: 'req-1',
      contextManifestChecksum: manifest,
      tokenizerRevision: 'tok:r1',
      promptTemplateRevision: 'prompt:r2',
      instructionRevision: 'instruction:r5',
      segments: [
        { ordinal: 0, kind: 'SYSTEM', packetKey: null, evidenceRefs: [], contentChecksum: H('system'), tokenCount: 12 },
        { ordinal: 1, kind: 'EVIDENCE', packetKey: 'packet:a', evidenceRefs: ['ev:1'], contentChecksum: H('evidence'), tokenCount: 30 },
      ],
    });

    const logical = buildPrefillContentIdentityV1({
      contextManifestChecksum: manifest,
      promptPlanChecksum: plan.checksumSha256,
      canonicalPacketSetHash: H('packets'),
      modelRevision: 'model:r7',
      adapterRevision: null,
      tokenizerRevision: 'tok:r1',
      promptTemplateRevision: 'prompt:r2',
      instructionRevision: 'instruction:r5',
      evidenceRevisionSetHash: H('evidence-revisions'),
      acePolicyRevision: 'ace-policy:r1',
      bitfrostRevision: 'bitfrost:r1',
      residencyPlanChecksum: H('residency-plan'),
      gpuExecutionIdentity: 'gpu:rtx3060ti:cuda12.1',
    });

    const physicalA = buildPrefillArtifactIdentityV1({
      contentIdentityChecksum: logical.checksumSha256,
      backendRevision: 'llama:r1',
      kvLayoutRevision: 'kv:r1',
      kvDtype: 'F16',
      quantizationRevision: null,
      ropeConfigRevision: 'rope:r1',
      tensorArtifactChecksums: [H('kv-a')],
    });
    const physicalB = buildPrefillArtifactIdentityV1({
      contentIdentityChecksum: logical.checksumSha256,
      backendRevision: 'tensorrt:r2',
      kvLayoutRevision: 'kv:r2',
      kvDtype: 'BF16',
      quantizationRevision: null,
      ropeConfigRevision: 'rope:r1',
      tensorArtifactChecksums: [H('kv-b')],
    });
    const contextPrefixIdentity = buildContextPrefixIdentityV1({
      modelRevision: 'model:r7',
      templateRevision: 'prompt:r2',
      toolSchemaRevision: 'tools:r1',
      systemPolicyRevision: 'policy:r1',
      stableEvidenceRevision: 'evidence:r1',
      stablePrefix: 'stable system policy and tool contract',
    });
    const composedContextPrefixIdentity = buildContextPrefixIdentityFromPrefillContentV1({
      contentIdentity: logical,
      stablePrefix: 'stable system policy and tool contract',
      toolSchemaRevision: 'tools:r1',
      systemPolicyRevision: 'policy:r1',
    });
    const tokenized = {
      content: logical, artifact: physicalA, prefix: composedContextPrefixIdentity,
      tokenIds: [1, 2, 3], authorizationScopeRevision: 'scope:1',
    };
    expect(comparePrefillTokenPrefixesV1({ previous: tokenized, current: tokenized }).eligible).toBe(true);
    expect(comparePrefillTokenPrefixesV1({
      previous: tokenized, current: { ...tokenized, authorizationScopeRevision: 'scope:2' },
    }).eligible).toBe(false);
    expect(() => comparePrefillTokenPrefixesV1({
      previous: tokenized, current: { ...tokenized, artifact: { ...physicalA, ropeConfigRevision: 'tampered' } },
    })).toThrow('PREFILL_TOKEN_PREFIX_BINDING_MISMATCH');
    const contextPrefixReuseObservation = buildContextPrefixReuseObservationV1({
      identity: contextPrefixIdentity,
      stablePrefix: 'stable system policy and tool contract',
      previousStablePrefix: 'stable system policy and tool contract\nold suffix',
      cachedPrefillTokens: 80,
      newPrefillTokens: 20,
      observedAt: '2026-09-06T20:00:00.000Z',
    });

    expect(physicalA.contentIdentityChecksum).toBe(physicalB.contentIdentityChecksum);
    expect(physicalA.checksumSha256).not.toBe(physicalB.checksumSha256);
    expect(plan.contextLimitTokens).toBe(65_536);
    expect(plan.reservedOutputTokens).toBe(8_192);
    expect(plan.maxInputTokens).toBe(57_344);

    const receipt = buildPrefillReceiptV1({
      requestId: 'req-1',
      workflowId: 'wf-1',
      dagNodeId: 'prefill-1',
      contentIdentity: logical,
      contextPrefixIdentity,
      contextPrefixReuseObservation,
      physicalArtifact: physicalA,
      selectedPacketKeys: ['packet:a'],
      evidenceRefs: ['ev:1'],
      ordinalRegistryChecksum: H('ordinal-registry'),
      promptTokenCount: 42,
      cacheStatus: 'MISS_COMPILED',
      deterministicContextConstruction: true,
      numericalParityMode: 'TOLERANCE_CROSS_ENV',
      producerRevision: 'prefill-compiler:r1',
      emittedAt: '2026-08-21T15:40:00.000Z',
    });

    expect(receipt.contentIdentity.checksumSha256).toBe(logical.checksumSha256);
    expect(receipt.contextPrefixIdentity?.checksum).toBe(contextPrefixIdentity.checksum);
    expect(composedContextPrefixIdentity.modelRevision).toBe(logical.modelRevision);
    expect(composedContextPrefixIdentity.templateRevision).toBe(logical.promptTemplateRevision);
    expect(composedContextPrefixIdentity.stableEvidenceRevision).toBe(logical.evidenceRevisionSetHash);

    const { schema: _schema, checksumSha256: _checksum, ...logicalInput } = logical;
    const adaptedLogical = buildPrefillContentIdentityV1({
      ...logicalInput,
      adapterRevision: `sha256:${'a'.repeat(64)}`,
    });
    const adaptedPrefixIdentity = buildContextPrefixIdentityFromPrefillContentV1({
      contentIdentity: adaptedLogical,
      stablePrefix: 'stable system policy and tool contract',
      toolSchemaRevision: 'tools:r1',
      systemPolicyRevision: 'policy:r1',
    });
    expect(adaptedPrefixIdentity.modelRevision).not.toBe(composedContextPrefixIdentity.modelRevision);
    expect(adaptedPrefixIdentity.checksum).not.toBe(composedContextPrefixIdentity.checksum);
    expect(receipt.contextPrefixReuseObservation?.prefixReuseRatio).toBe(0.8);

    const mismatchedPrefixIdentity = buildContextPrefixIdentityV1({
      modelRevision: 'different-model',
      templateRevision: 'prompt:r2',
      toolSchemaRevision: 'tools:r1',
      systemPolicyRevision: 'policy:r1',
      stableEvidenceRevision: 'evidence:r1',
      stablePrefix: 'stable system policy and tool contract',
    });
    expect(() => buildPrefillReceiptV1({
      requestId: 'req-1',
      workflowId: 'wf-1',
      dagNodeId: 'prefill-1',
      contentIdentity: logical,
      contextPrefixIdentity: mismatchedPrefixIdentity,
      contextPrefixReuseObservation: null,
      physicalArtifact: physicalA,
      selectedPacketKeys: ['packet:a'],
      evidenceRefs: ['ev:1'],
      ordinalRegistryChecksum: H('ordinal-registry'),
      promptTokenCount: 42,
      cacheStatus: 'MISS_COMPILED',
      deterministicContextConstruction: true,
      numericalParityMode: 'TOLERANCE_CROSS_ENV',
      producerRevision: 'prefill-compiler:r1',
      emittedAt: '2026-08-21T15:40:00.000Z',
    })).toThrow('prefill context prefix model revision does not match content identity');

    expect(() => buildPrefillReceiptV1({
      requestId: 'req-1',
      workflowId: 'wf-1',
      dagNodeId: 'prefill-1',
      contentIdentity: logical,
      contextPrefixIdentity: null,
      contextPrefixReuseObservation,
      physicalArtifact: physicalA,
      selectedPacketKeys: ['packet:a'],
      evidenceRefs: ['ev:1'],
      ordinalRegistryChecksum: H('ordinal-registry'),
      promptTokenCount: 42,
      cacheStatus: 'MISS_COMPILED',
      deterministicContextConstruction: true,
      numericalParityMode: 'TOLERANCE_CROSS_ENV',
      producerRevision: 'prefill-compiler:r1',
      emittedAt: '2026-08-21T15:40:00.000Z',
    })).toThrow('prefill context prefix reuse observation requires context prefix identity');
  });

  it('rejects prefill content identity missing the ACE/BitFrost boundary fields', () => {
    const manifest = H('manifest-2');
    const base = {
      contextManifestChecksum: manifest,
      promptPlanChecksum: H('plan-2'),
      canonicalPacketSetHash: H('packets-2'),
      modelRevision: 'model:r8',
      adapterRevision: null as string | null,
      tokenizerRevision: 'tok:r2',
      promptTemplateRevision: 'prompt:r3',
      instructionRevision: 'instruction:r6',
      evidenceRevisionSetHash: H('evidence-revisions-2'),
    };

    expect(() =>
      buildPrefillContentIdentityV1({
        ...base,
        acePolicyRevision: 'ace-policy:r2',
        bitfrostRevision: 'bitfrost:r2',
        residencyPlanChecksum: H('residency-plan-2'),
        gpuExecutionIdentity: 'gpu:rtx3060ti:cuda12.1',
        // @ts-expect-error missing/extra field must be rejected by the strict schema
        extraUnknownField: 'not-allowed',
      }),
    ).toThrow();

    const complete = buildPrefillContentIdentityV1({
      ...base,
      acePolicyRevision: 'ace-policy:r2',
      bitfrostRevision: 'bitfrost:r2',
      residencyPlanChecksum: H('residency-plan-2'),
      gpuExecutionIdentity: 'gpu:rtx3060ti:cuda12.1',
    });
    expect(complete.acePolicyRevision).toBe('ace-policy:r2');
    expect(complete.bitfrostRevision).toBe('bitfrost:r2');
    expect(complete.residencyPlanChecksum).toBe(H('residency-plan-2'));
    expect(complete.gpuExecutionIdentity).toBe('gpu:rtx3060ti:cuda12.1');
  });

  it('rejects a prompt plan that exceeds the reserved-output budget', () => {
    expect(() => buildPromptPlanV1({
      requestId: 'req-budget',
      contextManifestChecksum: H('manifest-budget'),
      tokenizerRevision: 'tok:r1',
      promptTemplateRevision: 'prompt:r1',
      instructionRevision: 'instruction:r1',
      contextLimitTokens: 1_024,
      reservedOutputTokens: 256,
      maxInputTokens: 768,
      segments: [
        { ordinal: 0, kind: 'SYSTEM', packetKey: null, evidenceRefs: [], contentChecksum: H('system-budget'), tokenCount: 769 },
      ],
    })).toThrow(/exceeds maxInputTokens/);
  });

  it('rejects a budget whose input and output reservations exceed the context limit', () => {
    expect(() => buildPromptPlanV1({
      requestId: 'req-invalid-budget',
      contextManifestChecksum: H('manifest-invalid-budget'),
      tokenizerRevision: 'tok:r1',
      promptTemplateRevision: 'prompt:r1',
      instructionRevision: 'instruction:r1',
      contextLimitTokens: 1_024,
      reservedOutputTokens: 512,
      maxInputTokens: 513,
      segments: [
        { ordinal: 0, kind: 'SYSTEM', packetKey: null, evidenceRefs: [], contentChecksum: H('system-invalid-budget'), tokenCount: 1 },
      ],
    })).toThrow(/exceeds contextLimitTokens/);
  });

  it('binds derived features to input/output checksums without granting authority', () => {
    const receipt = buildPrefillDerivedFeatureReceiptV1({
      requestId: 'req-derived-1', dagNodeId: 'node:pca', inputChecksum: H('input'), outputChecksum: H('output'),
      featureKind: 'PCA', featureRevision: 'pca:v1', sourceRevision: 'source:v1', representationRevision: 'semantic_768:v1',
      dimensions: [15, 128], canonicalAuthority: false, writesPerformed: false, producerRevision: 'fixture:pca:v1',
    });
    expect(receipt.checksumSha256).toHaveLength(64);
    expect(receipt.canonicalAuthority).toBe(false);
  });

  it('rejects duplicate nodes and produces a deterministic DAG receipt', () => {
    const base = {
      requestId: 'req-dag-receipt-1', pipelineChecksum: H('pipeline'),
      nodes: [
        { dagNodeId: 'node:query', inputChecksum: H('in-a'), outputChecksum: H('out-a'), nodeRevision: 'node:v1' },
        { dagNodeId: 'node:plan', inputChecksum: H('out-a'), outputChecksum: H('out-b'), nodeRevision: 'node:v1' },
      ],
      status: 'PLANNED' as const, canonicalAuthority: false as const, writesPerformed: false as const, producerRevision: 'dag:v1',
    };
    const first = buildPrefillDagExecutionReceiptV1(base);
    const second = buildPrefillDagExecutionReceiptV1(base);
    expect(first.checksumSha256).toBe(second.checksumSha256);
    expect(verifyPrefillDagExecutionReceiptV1(first)).toEqual(first);
    expect(() => verifyPrefillDagExecutionReceiptV1({ ...first, status: 'BLOCKED_LINEAGE' }))
      .toThrow('PREFILL_DAG_RECEIPT_CHECKSUM_MISMATCH');
    expect(() => verifyPrefillDagExecutionReceiptV1({ ...first, nodes: [first.nodes[0], first.nodes[0]] }))
      .toThrow('PREFILL_DAG_RECEIPT_DUPLICATE_NODE');
    expect(() => buildPrefillDagExecutionReceiptV1({ ...base, nodes: [...base.nodes, base.nodes[0]] })).toThrow('PREFILL_DAG_RECEIPT_DUPLICATE_NODE');
  });
});
