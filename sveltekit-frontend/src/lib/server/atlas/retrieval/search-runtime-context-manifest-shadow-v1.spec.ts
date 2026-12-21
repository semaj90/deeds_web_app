import { describe, expect, it, vi } from 'vitest';

import { createChunkRetrievalProfileV2 } from './chunk-retrieval-profile-v2.js';
import { runSearchRuntimeContextManifestShadowV1 } from './search-runtime-context-manifest-shadow-v1.js';
import { bridgeSemanticSearchAceV1, invokeSemanticAcePlanV1 } from '../context/semantic-search-ace-bridge-v1.js';
import { countLlama8090TokensV1 } from '../context/task-evidence-brief-v1.js';
import type { SearchRuntimeLiveFeatureSupplementV1 } from './search-runtime-live-feature-join-v1.js';
import { CANDIDATE_FEATURE_NAMES } from '../contracts/feature-extraction-v1.js';
import { createNaryFactProposalV1 } from '../graph/nary-fact-proposal-v1.js';
import { canonicalSha256V1 } from '../prefill/canonical-hash-v1.js';
import { DOMAIN_TAXONOMY_VERSION } from '../domain-taxonomy.js';
import { sourceRevisionOfBytes } from '../execution/topk-evidence-fetch-v1.js';

const WORKSPACE = `sha256:${'a'.repeat(64)}`;
const SOURCE_TEXT = 'export function one() {}';
const SOURCE_BYTES = new TextEncoder().encode(SOURCE_TEXT);
const SOURCE = sourceRevisionOfBytes(SOURCE_BYTES);
const sourceFetchPort = {
  readBytes: (ref: string) => ref === 'src/one.ts' ? SOURCE_BYTES : null,
  lookupSpan: (candidate: { canonicalId: string }) => candidate.canonicalId ? {
    sourceRef: 'src/one.ts', unit: 'bytes' as const, start: 0, end: SOURCE_BYTES.length,
  } : null,
};

function domainClassification() {
  const body = { schemaVersion: 'atlas.okf.domain-classification.v1' as const, subjectRef: 'src/one.ts',
    subjectKind: 'file' as const, domainId: 'retrieval', taxonomyRevision: DOMAIN_TAXONOMY_VERSION,
    confidence: 0.9, evidenceRefs: ['ev:1'], sourceRevision: SOURCE, producerId: 'rules',
    producerRevision: 'rules:r1', lifecycle: 'DERIVED' as const };
  return { packetKey: 'packet:one', classification: { ...body,
    classificationId: `okf-domain-classification:${canonicalSha256V1(body)}` } };
}

function response() {
  return {
    packets: [{
      chunk_id: '11111111-1111-4111-8111-111111111111',
      packet_key: 'packet:one',
      symbol_version_id: 'symbol-version:one',
      source_ref: 'src/one.ts',
      workspace_revision: WORKSPACE,
      source_revision: SOURCE,
      domain_class: 'retrieval',
      dense: { score: 0.9 },
      lexical: { score: 0.8 },
      ast: { score: 0.7 },
      authority: { score: 0.6 },
      metadata: { score: 0.5, domain: 'retrieval' },
      recency: { score: 0.4 },
      retrieval_score: 0.9,
      fusion_score: 0.88,
      fusion_rank: 1,
    }],
    provenance: { readOnly: true },
  } as any;
}

function config() {
  return {
    requestId: 'request:one',
    policyRevision: 'policy:r1',
    workspaceRevision: WORKSPACE,
    representationRevision: 'semantic_768:r1',
    candidateSnapshotRevision: 'snapshot:r1',
    producerRevision: 'live-feature-join:r1',
    taskKind: 'DEBUG',
    retrievalPolicyRevision: 'retrieval-policy:r1',
    acePlaybookRevision: 'ace-playbook:r1',
    tokenBudget: 512,
    graphRevision: 'graph:r1',
    resolveFeatureSources: async () => ({
      profiles: [createChunkRetrievalProfileV2({
      schemaVersion: 'atlas.chunk-retrieval-profile.v2',
      canonicalChunkId: 'chunk:canonical:one',
      chunkRowId: '11111111-1111-4111-8111-111111111111',
      packetKey: 'packet:one',
      repositoryId: 'repo:root',
      repositoryRelativePath: 'src/one.ts',
      sourceIdentityKey: 'repo:root:src/one.ts',
      sourceRef: 'src/one.ts',
      workspaceRevision: WORKSPACE,
      sourceRevision: SOURCE,
      lexicalStructural: {
        language: 'typescript',
        symbolKind: 'function',
        symbolName: 'one',
        astNodeType: 'function_declaration',
        astPath: ['program', 'function_declaration'],
      },
      semantic: {
        embeddingRepresentation: 'semantic_768',
        representationRevision: 'semantic_768:r1',
        modelRevision: 'embeddinggemma:r1',
      },
      domainTopic: { primaryDomain: 'retrieval', domainConfidence: 0.9 },
      topology: { pageRank: 0.6 },
      revisions: {
        featureRevision: 'features:r1',
        graphRevision: 'graph:r1',
        topologyRevision: 'topology:r1',
      },
      evidenceRefs: ['postgres:atlas_packet_chunk_lineage:packet:one'],
      })],
      supplements: [{
      packetKey: 'packet:one',
      chunkRowId: '11111111-1111-4111-8111-111111111111', sourceRevision: SOURCE, workspaceRevision: WORKSPACE, requestId: 'request:one',
      retrievalFrequency: 0.3,
      executionUtility: 0.2,
      processFit: 0.1,
      featureRevision: 'features:r1',
      producerRevisions: {
        retrievalFrequency: 'hotness:r1',
        executionUtility: 'execution-utility:r1',
        processFit: 'process-fit:r1',
      },
      evidenceRefs: ['postgres:atlas_execution_utility:packet:one'],
      } satisfies SearchRuntimeLiveFeatureSupplementV1],
    }),
  };
}

describe('SearchRuntime ContextManifest shadow caller v1', () => {
  it.runIf(process.env.ATLAS_TEST_LIVE_TOKENIZER === '1')('counts the actual serialized manifest with the loaded tokenizer', async () => {
    const result = response();
    result.packets[0].content = 'export function one() {}';
    const shadow = await runSearchRuntimeContextManifestShadowV1({ query: 'find one', response: result, config: { ...config(), tokenBudget: 4096 } });
    const plan = await bridgeSemanticSearchAceV1({ shadow, packets: result.packets, requestId: 'request:one', query: 'find one',
      workspaceRevision: WORKSPACE, binding: {
        tokenizerRevision: 'ornith-1.5-9b:live', modelRevision: 'ornith-1.5-9b',
        promptTemplateRevision: 'template:1', instructionRevision: 'instruction:1',
        adapterRevision: null, toolSchemaRevision: 'tools:1', systemPolicyRevision: 'policy:1',
        stablePrefix: 'Evidence', sourceFetchPort, countTokens: (text) => countLlama8090TokensV1({ text, modelId: 'ornith-1.5-9b' }),
        instructionText: 'Use only the supplied evidence.', countChatTokens: async () => ({ tokens: 100,
          modelId: 'ornith-1.5-9b', tokenSha256: 'a'.repeat(64), promptSha256: 'b'.repeat(64) }),
      } });
    expect(plan.serializedManifestTokenCount).toBeGreaterThan(0);
    expect(plan.serializedManifestTokenCount).toBeLessThanOrEqual(4096);
  }, 15000);
  it('binds admitted search evidence to the prompt plan and rejects stale source authority', async () => {
    const result = response();
    result.packets[0].content = 'export function one() {}';
    const shadow = await runSearchRuntimeContextManifestShadowV1({ query: 'find one', response: result, config: config() });
    const binding = {
      tokenizerRevision: 'fixture-tokenizer', promptTemplateRevision: 'template:1',
      instructionRevision: 'instruction:1', modelRevision: 'model:1', adapterRevision: null,
      toolSchemaRevision: 'tools:1', systemPolicyRevision: 'policy:1', stablePrefix: 'Evidence', sourceFetchPort,
      instructionText: 'Use only the supplied evidence.', countChatTokens: async () => ({ tokens: 100,
        modelId: 'model:1', tokenSha256: 'a'.repeat(64), promptSha256: 'b'.repeat(64) }),
      countTokens: async (s: string) => s.split(/\s+/).length,
    };
    const input = { shadow, packets: result.packets, requestId: 'request:one', query: 'find one', workspaceRevision: WORKSPACE, binding };
    const plan = await bridgeSemanticSearchAceV1(input);
    expect(plan.promptPlan.contextManifestChecksum).toBe(shadow.manifest?.manifest.identityChecksum);
    expect(shadow.manifest?.manifest.v1.query).toBe('find one');
    await expect(bridgeSemanticSearchAceV1({ ...input, query: 'different query' })).rejects.toThrow('QUERY_BINDING_MISMATCH');
    const other = await runSearchRuntimeContextManifestShadowV1({ query: 'find another', response: result, config: config() });
    if (shadow.status !== 'ADMITTED' || other.status !== 'ADMITTED') throw new Error('EXPECTED_ADMITTED');
    expect(other.manifest.manifest.identityChecksum).not.toBe(shadow.manifest.manifest.identityChecksum);
    await expect(bridgeSemanticSearchAceV1({ ...input, shadow: { ...shadow, manifest: { ...shadow.manifest,
      manifest: { ...shadow.manifest.manifest, v1: { ...shadow.manifest.manifest.v1, query: 'tampered' } },
    } } })).rejects.toThrow('QUERY_BINDING_MISMATCH');
    await expect(bridgeSemanticSearchAceV1({ ...input, shadow: { ...shadow, manifest: { ...shadow.manifest,
      manifest: { ...shadow.manifest.manifest, v1: { ...shadow.manifest.manifest.v1, query: 'tampered' } },
    } }, query: 'tampered' })).rejects.toThrow('QUERY_CHECKSUM_MISMATCH');
    expect(plan.sourceBindings[0]?.sourceRevision).toBe(SOURCE);
    expect(plan.sourceBindings[0]).toMatchObject({ domainHint: 'retrieval', domainHintAuthority: false });
    await expect(bridgeSemanticSearchAceV1({ ...input, binding: { ...binding, countTokens: async () => 5000 } })).rejects.toThrow('TOKEN_BUDGET_EXCEEDED');
    expect(plan.promptPlan.segments.map(s => s.kind)).toEqual(['SYSTEM', 'INSTRUCTION', 'EVIDENCE', 'USER_QUERY']);
    let countedMessages: readonly { role: string; content: string }[] = [];
    const counted = await bridgeSemanticSearchAceV1({ ...input, binding: { ...binding,
      countChatTokens: async messages => { countedMessages = messages; return { tokens: 100, modelId: 'model:1',
        tokenSha256: 'a'.repeat(64), promptSha256: 'b'.repeat(64) }; } } });
    expect(countedMessages).toEqual([{ role: 'system', content: 'Evidence' },
      { role: 'user', content: 'Use only the supplied evidence.\n\nexport function one() {}\n\nfind one' }]);
    expect(counted.chatMessagesChecksum).toMatch(/^[a-f0-9]{64}$/);
    const invoke = vi.fn(async () => ({ content: 'verified' }));
    await expect(invokeSemanticAcePlanV1(structuredClone(counted), { invoke } as never)).rejects.toThrow('COUNTED_DISPATCH_REQUIRED');
    await invokeSemanticAcePlanV1(counted, { invoke } as never);
    expect(invoke).toHaveBeenCalledWith('Evidence', countedMessages[1].content, expect.objectContaining({
      modelRevision: 'model:1', expectedPromptTokenSha256: 'a'.repeat(64), maxInputTokens: Math.min(4096, shadow.manifest!.manifest.v1.tokenBudget),
    }), undefined, undefined);
    await expect(invokeSemanticAcePlanV1(counted, { invoke } as never)).rejects.toThrow('COUNTED_DISPATCH_REQUIRED');
    await expect(bridgeSemanticSearchAceV1({ ...input, binding: { ...binding, countChatTokens: async () => ({ tokens: 4097, modelId: 'model:1', tokenSha256: 'a'.repeat(64), promptSha256: 'b'.repeat(64) }) } })).rejects.toThrow('CHAT_TOKEN_BUDGET_EXCEEDED');
    await expect(bridgeSemanticSearchAceV1({ ...input, binding: { ...binding, countChatTokens: async () => ({ tokens: NaN, modelId: 'model:1', tokenSha256: 'a'.repeat(64), promptSha256: 'b'.repeat(64) }) } })).rejects.toThrow('CHAT_TOKEN_COUNT_INVALID');
    if (shadow.status !== 'ADMITTED') throw new Error('EXPECTED_ADMITTED');
    await expect(bridgeSemanticSearchAceV1({ ...input, shadow: { ...shadow, manifest: {
      ...shadow.manifest, manifest: { ...shadow.manifest.manifest, identityChecksum: 'f'.repeat(64) },
    } } })).rejects.toThrow('MANIFEST_CHECKSUM_MISMATCH');
    await expect(bridgeSemanticSearchAceV1({ ...input, workspaceRevision: 'stale' })).rejects.toThrow('SNAPSHOT_MISMATCH');
    await expect(bridgeSemanticSearchAceV1({ ...input, packets: [{ ...result.packets[0], source_ref: undefined }] })).rejects.toThrow('SOURCE_AUTHORITY_MISMATCH');
    await expect(bridgeSemanticSearchAceV1({ ...input, packets: [{ ...result.packets[0], content: 'substituted content' }] })).rejects.toThrow('SOURCE_BYTES_MISMATCH');
    await expect(bridgeSemanticSearchAceV1({ ...input, binding: { ...binding, sourceFetchPort: { ...sourceFetchPort,
      readBytes: () => new TextEncoder().encode('stale source'),
    } } })).rejects.toThrow('SOURCE_BYTES_UNQUALIFIED');
    await expect(bridgeSemanticSearchAceV1({ ...input, shadow: { ...shadow, status: 'UNAVAILABLE', reason: 'FEATURE_SOURCE_PROVIDER_FAILED', join: null, manifest: null } })).rejects.toThrow('ADMISSION_REQUIRED');
  });
  it('binds a bounded tile to the same admitted snapshot before manifest assembly', async () => {
    let checksum = '';
    const result = await runSearchRuntimeContextManifestShadowV1({ response: response(), config: {
      ...config(), featureTile: { featureNames: CANDIDATE_FEATURE_NAMES.slice(0, 16),
        resolveEvidence: async (input) => {
          checksum = input.snapshotChecksum;
          return { naryProposals: [], domainClassifications: [domainClassification()] };
        } },
    } });
    if (result.status !== 'ADMITTED') throw new Error(result.reason);
    expect(checksum).toBe(result.join.snapshot?.snapshotChecksum);
    expect(result.featureTile?.rowBindings).toEqual([{ packetKey: 'packet:one', candidateOrdinal: 0,
      taxonomyDomainId: 'retrieval', naryProposalChecksums: [] }]);
    expect(result.manifest.manifest.v1.candidateCount).toBe(1);
    expect(result.tileManifestBinding?.manifestIdentityChecksum).toBe(result.manifest.manifest.identityChecksum);
    expect(result.tileManifestBinding?.checksum).toMatch(/^[a-f0-9]{64}$/);
  });

  it('blocks stale graph evidence and unavailable tile readers before manifest assembly', async () => {
    const stale = createNaryFactProposalV1({ sourceRef: 'src/one.ts', sourceRevision: SOURCE,
      workspaceRevision: WORKSPACE, packetKey: 'packet:one', graphRevision: 'graph:stale',
      producerRevision: 'fixture:r1', predicate: 'IMPLEMENTS', admission: 'PROPOSED',
      participants: [{ canonicalId: 'a', role: 'subject', entityType: 'symbol' },
        { canonicalId: 'b', role: 'object', entityType: 'symbol' },
        { canonicalId: 'c', role: 'evidence', entityType: 'packet' }], evidenceRefs: ['ev:1'] });
    for (const evidence of [null, { naryProposals: [stale], domainClassifications: [] },
      { naryProposals: [], domainClassifications: [{ ...domainClassification(),
        classification: { ...domainClassification().classification, sourceRevision: WORKSPACE } }] }]) {
      const result = await runSearchRuntimeContextManifestShadowV1({ response: response(), config: {
        ...config(), featureTile: { featureNames: CANDIDATE_FEATURE_NAMES.slice(0, 16),
          resolveEvidence: async () => evidence },
      } });
      expect(result).toMatchObject({ status: 'BLOCKED', reason: 'FEATURE_TILE_EVIDENCE_UNAVAILABLE_OR_INVALID', manifest: null });
    }
  });
  it('reports unavailable rather than inventing revisions or feature sources', async () => {
    const result = await runSearchRuntimeContextManifestShadowV1({ response: response() });
    expect(result).toMatchObject({
      status: 'UNAVAILABLE',
      reason: 'REVISION_QUALIFIED_FEATURE_SOURCE_PROVIDER_NOT_CONFIGURED',
      manifest: null,
      writesPerformed: false,
      canonicalAuthority: false,
      rankingPromotion: false,
    });
  });

  it('blocks the existing live join when a candidate profile is absent', async () => {
    const result = await runSearchRuntimeContextManifestShadowV1({
      response: response(),
      config: {
        ...config(),
        resolveFeatureSources: async () => ({ profiles: [], supplements: [] }),
      },
    });
    expect(result.status).toBe('BLOCKED');
    if (result.status !== 'BLOCKED') throw new Error('EXPECTED_BLOCKED');
    expect(result.join?.rejections).toEqual([
      expect.objectContaining({ packetKey: 'packet:one', code: 'PROFILE_NOT_FOUND_FOR_CHUNK' }),
    ]);
    expect(result.manifest).toBeNull();
  });

  it('keeps provider failures isolated from the search response', async () => {
    const result = await runSearchRuntimeContextManifestShadowV1({
      response: response(),
      config: { ...config(), resolveFeatureSources: async () => { throw new Error('reader unavailable'); } },
    });
    expect(result).toMatchObject({ status: 'UNAVAILABLE', reason: 'FEATURE_SOURCE_PROVIDER_FAILED', manifest: null });
  });

  it('rejects a manifest graph revision that disagrees with its profiles', async () => {
    const result = await runSearchRuntimeContextManifestShadowV1({
      response: response(),
      config: { ...config(), graphRevision: 'graph:r2' },
    });
    expect(result).toMatchObject({ status: 'BLOCKED', reason: 'MANIFEST_GRAPH_REVISION_MISMATCH', manifest: null });
  });

  it('composes a read-only ContextManifest from the existing admitted live join', async () => {
    const result = await runSearchRuntimeContextManifestShadowV1({ response: response(), config: config() });
    expect(result.status).toBe('ADMITTED');
    if (result.status !== 'ADMITTED') throw new Error('EXPECTED_ADMITTED');
    expect(result.join.acceptedCount).toBe(1);
    expect(result.manifest.manifest.v1.candidateCount).toBe(1);
    expect(result.manifest.manifest.identityInput.evidenceRevisions).toMatchObject({
      representationRevision: 'semantic_768:r1',
      featureRevision: 'features:r1',
    });
    expect(result.writesPerformed).toBe(false);
    expect(result.canonicalAuthority).toBe(false);
    expect(result.rankingPromotion).toBe(false);
  });
});
