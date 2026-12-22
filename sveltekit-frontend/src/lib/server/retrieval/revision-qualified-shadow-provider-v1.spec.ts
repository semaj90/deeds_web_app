import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { materializeCandidateOrdinalMap } from '../atlas/features/canonical-candidate-v1.js';
import { buildWorkspaceRevisionRecordV1, buildWorkspaceSourceBindingsV1 } from '../atlas/identity/workspace-source-binding-v1.js';
import { buildRevisionAuthorityEnvelopeV1 } from '../atlas/identity/revision-authority-envelope-v1.js';
import { createRevisionQualifiedScoreSourceV1 } from './revision-qualified-score-source-v1.js';
import { createChunkRetrievalProfileV2 } from '../atlas/retrieval/chunk-retrieval-profile-v2.js';
import {
  createRevisionQualifiedShadowFeatureResolverV1,
  resolveRevisionQualifiedShadowSourcesV1,
  type CanonicalShadowProvidersV1,
} from './revision-qualified-shadow-provider-v1.js';

const sourceBytes = new TextEncoder().encode('export const café = "ok";');
const sha256 = (value: Uint8Array) => createHash('sha256').update(value).digest('hex');
const sourceRevision = `sha256:${sha256(sourceBytes)}`;
const workspaceFixture = buildWorkspaceRevisionRecordV1({
  repositoryId: 'repo:root', gitObjectFormat: 'sha1',
  baseCommitOid: 'a'.repeat(40), baseTreeOid: 'b'.repeat(40), dirty: false,
  entries: [{ sourceRef: 'src/one.ts', sourceRevision, contentDigest: sha256(sourceBytes),
    byteLength: sourceBytes.length, gitBlobOid: 'c'.repeat(40) }],
  generatedAt: '2026-09-02T00:00:00.000Z', producerRevision: 'fixture',
});
const workspaceRevision = workspaceFixture.record.workspaceRevision;

function fixture() {
  const ordinalMap = materializeCandidateOrdinalMap({
    candidateSnapshotRevision: 'snapshot:r1',
    workspaceRevision,
    producerRevision: 'candidate-map:r1',
    candidates: [{
      canonicalId: 'symbol-version:one',
      packetKey: 'packet:one',
      sourceRef: 'src/one.ts',
      treeNodeId: null,
      symbolVersionId: 'symbol-version:one',
      workspaceRevision,
      sourceRevision,
      graphRevision: 'graph:r1',
      semanticRevision: 'semantic_768:r1',
      degradedIdentity: false,
      evidenceRefs: ['evidence:one'],
      representationBindings: [{ representationId: 'semantic_768', family: 'EMBEDDINGGEMMA_MRL',
        dimensions: 768, modelRevision: 'embeddinggemma:r1', projectionKind: 'NONE',
        sourceRepresentationId: null, projectionRevision: null, normalized: true,
        available: true, availabilityReason: null }],
    }],
  });
  const candidate = ordinalMap.candidates[0]!;
  const startByte = new TextEncoder().encode('export const ').length;
  const endByte = sourceBytes.length;
  const spanBytes = sourceBytes.subarray(startByte, endByte);
  const profile = createChunkRetrievalProfileV2({
    schemaVersion: 'atlas.chunk-retrieval-profile.v2',
    canonicalChunkId: 'chunk:one',
    chunkRowId: '11111111-1111-4111-8111-111111111111',
    packetKey: 'packet:one',
    repositoryId: 'repo:root',
    repositoryRelativePath: 'src/one.ts',
    sourceIdentityKey: 'repo:root:src/one.ts',
    sourceRef: 'src/one.ts',
    workspaceRevision,
    sourceRevision,
    lexicalStructural: { language: 'typescript', symbolName: 'café' },
    semantic: { embeddingRepresentation: 'semantic_768', representationRevision: 'semantic_768:r1' },
    revisions: { featureRevision: 'features:r1', graphRevision: 'graph:r1' },
    evidenceRefs: ['evidence:one'],
  });
  const providerSnapshot = {
    ordinalMap,
    candidates: [{
      candidateOrdinal: candidate.candidateOrdinal,
      canonicalCandidateId: candidate.canonicalId,
      packetKey: candidate.packetKey!,
      sourceRef: candidate.sourceRef!,
      sourceRevision: candidate.sourceRevision,
      workspaceRevision: candidate.workspaceRevision,
      expectedContentSha256: sha256(sourceBytes),
      startByte,
      endByte,
      expectedSpanSha256: sha256(spanBytes),
    }],
  };
  const providers: CanonicalShadowProvidersV1 = {
    loadSnapshot: async () => providerSnapshot,
    readSource: async () => sourceBytes,
    verifySourceBinding: async (candidate, sourceText) => {
      const submittedBytes = new TextEncoder().encode(sourceText);
      const content = {
        schema: 'atlas.grounded-extraction-source-binding-receipt.v1' as const,
        status: 'VERIFIED_SOURCE_BINDING' as const,
        canonicalPacketKey: candidate.packetKey,
        storagePacketKey: candidate.packetKey,
        packetResolutionSource: 'V2_DIRECT' as const,
        sourceRef: candidate.sourceRef,
        sourceRevision: candidate.sourceRevision,
        workspaceRevision: candidate.workspaceRevision,
        sourceBindingChecksum: `sha256:${'b'.repeat(64)}`,
        submittedTextChecksum: `sha256:${sha256(submittedBytes)}`,
        byteLength: submittedBytes.byteLength,
        canonicalAuthority: false as const,
        writesPerformed: false as const,
      };
      return { ...content, checksum: `sha256:${sha256(new TextEncoder().encode(JSON.stringify(content)))}` };
    },
    loadProfile: async () => profile,
    readChunkLineage: async (requests, repoId) => requests.map(request => ({
      ...request, status: 'CHUNK_REVISION_QUALIFIED' as const, packetKey: 'packet:one',
      canonicalChunkId: 'chunk:one', evidenceRefs: [`repo:${repoId}`],
    })),
    loadSupplement: async () => ({
      packetKey: 'packet:one',
      chunkRowId: '11111111-1111-4111-8111-111111111111', sourceRevision, workspaceRevision, requestId: 'request:one',
      retrievalFrequency: 0.2,
      executionUtility: 0.3,
      processFit: 0.4,
      featureRevision: 'features:r1',
      producerRevisions: {
        retrievalFrequency: 'frequency:r1',
        executionUtility: 'utility:r1',
        processFit: 'process:r1',
      },
      evidenceRefs: ['evidence:one'],
    }),
  };
  return { ordinalMap, providerSnapshot, providers, profile, candidate };
}

const request = {
  requestId: 'request:one',
  workspaceRevision,
  packets: [{ packet_key: 'packet:one' }],
};

describe('revision-qualified shadow source provider v1', () => {
  it('composes verified source evidence with the same scoring ordinal map', async () => {
    const { providers, ordinalMap, candidate } = fixture();
    const { record, entries } = workspaceFixture;
    const bindings = buildWorkspaceSourceBindingsV1({ record, entries, trackedAtBaseCommit: new Map(),
      dirtyRelativeToBaseCommit: new Map(), producerRevision: 'fixture' });
    const revisionAuthority = buildRevisionAuthorityEnvelopeV1({ record, bindings });
    const scope = { requestId: request.requestId, workspaceRevision, actorId: 'actor:one',
      workspaceId: 'workspace:one', readOnly: true, candidates: [{ packet_key: candidate.packetKey,
        chunk_id: '11111111-1111-4111-8111-111111111111', symbol_version_id: candidate.symbolVersionId,
        source_ref: candidate.sourceRef, source_revision: sourceRevision, workspace_revision: workspaceRevision,
        dense: { score: 0.9 }, lexical: { score: 0.8 }, ast: { score: 0.7 }, authority: { score: 0.6 },
        metadata: { domain: 'retrieval', score: 0.5 }, recency: { score: 0.4 },
        retrieval_score: 0.9, fusion_score: 0.88, fusion_rank: 1 }] as never };
    const source = createRevisionQualifiedScoreSourceV1({ manifest: null, policyRevision: 'policy:r1',
      representationRevision: 'semantic_768:r1', producerRevision: 'score:r1', taskKind: 'DEBUG',
      resolveOwners: async () => ({ owners: providers, revisionAuthority }) });
    expect(ordinalMap.rowCount).toBe(1);
    const bundle = await source.resolve(scope);
    expect(bundle?.ordinalMapChecksum).toBe(ordinalMap.ordinalMapChecksum);
    expect(bundle?.candidateCount).toBe(1);
    expect(bundle?.snapshot.rows[0]?.representationBindings).toEqual(ordinalMap.candidates[0]?.representationBindings);
    const { admitCurrentGraphFeatureSnapshotV1 } = await import('../atlas/graph/graph-feature-snapshot-contract-v1.js');
    const graphAdmission = admitCurrentGraphFeatureSnapshotV1({ workspaceRevision, graphRevision: 'graph:r1',
      ordinalMapChecksum: ordinalMap.ordinalMapChecksum, graphManifestStatus: 'SEALED_CURRENT',
      projectionBinding: { projectionRevision: 'projection:r1', nodeTableHash: 'nodes:r1', edgeTableHash: 'edges:r1' },
      expectedPacketKeys: ['packet:one'], rows: [{ packetKey: 'packet:one', graphNodeKey: 'node:one',
        sourceRef: candidate.sourceRef!, sourceRevision, graphRevision: 'graph:r1', pagerank: 0.37,
        personalizedPageRank: null, communityId: null, algorithmRevisions: ['pagerank:r1'] }] });
    const withGraph = createRevisionQualifiedScoreSourceV1({ manifest: null, policyRevision: 'policy:r1',
      representationRevision: 'semantic_768:r1', producerRevision: 'score:r1', taskKind: 'DEBUG',
      resolveOwners: async () => ({ owners: providers, revisionAuthority, loadGraphAdmission: async () => graphAdmission }) });
    const graphBundle = await withGraph.resolve(scope);
    expect(graphBundle?.snapshot.rows[0]?.graphAuthority).toBe(0.37);
    expect(graphBundle?.snapshot.rows[0]?.laneMask).toContain('graph');
    expect(await source.resolve({ ...scope, workspaceRevision: 'stale' })).toBeNull();
    expect(await source.resolve({ ...scope, readOnly: false })).toBeNull();
    const tampered = createRevisionQualifiedScoreSourceV1({ manifest: null, policyRevision: 'policy:r1',
      representationRevision: 'semantic_768:r1', producerRevision: 'score:r1', taskKind: 'DEBUG',
      resolveOwners: async () => ({ revisionAuthority, owners: { ...providers,
        loadSnapshot: async () => ({ ...fixture().providerSnapshot,
          ordinalMap: { ...ordinalMap, ordinalMapChecksum: 'f'.repeat(64) } }),
      } }) });
    expect(await tampered.resolve(scope)).toBeNull();
    const differentRepresentation = createRevisionQualifiedScoreSourceV1({ manifest: null, policyRevision: 'policy:r1',
      representationRevision: 'other:r1', producerRevision: 'score:r1', taskKind: 'DEBUG',
      resolveOwners: async () => ({ owners: providers, revisionAuthority }) });
    expect(await differentRepresentation.resolve(scope)).toBeNull();
  });
  it('rejects a supplement from another request even with matching source revisions', async () => {
    const { providers } = fixture();
    const original = await providers.loadSupplement({} as never) as Record<string, unknown>;
    const result = await resolveRevisionQualifiedShadowSourcesV1(request, {
      ...providers, loadSupplement: async () => ({ ...original, requestId: 'request:other' }),
    });
    expect(result).toMatchObject({ status: 'UNAVAILABLE', reason: 'SUPPLEMENT_LINEAGE_MISSING' });
  });
  it('uses the canonical ordinal-map integrity verifier and remains not admitted', async () => {
    const { providers } = fixture();
    const result = await resolveRevisionQualifiedShadowSourcesV1(request, providers);
    expect(result.status).toBe('SOURCE_VERIFIED_NOT_ADMITTED');
    expect(result.admission).toBe('NOT_PERFORMED');
    expect(result.rows?.profiles).toHaveLength(1);
  });

  it('connects the shadow resolver only for the requested representation', async () => {
    const { providers } = fixture();
    const resolve = createRevisionQualifiedShadowFeatureResolverV1(providers);
    const input = { ...request, packets: request.packets as never, representationRevision: 'semantic_768:r1' };
    await expect(resolve(input)).resolves.toMatchObject({ profiles: [{ packetKey: 'packet:one' }], supplements: [{ requestId: 'request:one' }] });
    await expect(resolve({ ...input, representationRevision: 'other:r1' })).resolves.toBeNull();
    await expect(resolve({ ...input, representationRevision: '' })).resolves.toBeNull();
  });

  it('requires independently qualified chunk membership for the profile', async () => {
    const { providers } = fixture();
    const read = providers.readChunkLineage!;
    const result = await resolveRevisionQualifiedShadowSourcesV1(request, {
      ...providers,
      readChunkLineage: async (requests, repo) => (await read(requests, repo)).map(row =>
        row.status === 'CHUNK_REVISION_QUALIFIED' ? { ...row, canonicalChunkId: 'chunk:other' } : row
      ),
    });
    expect(result).toMatchObject({ status: 'UNAVAILABLE', reason: 'PROFILE_CHUNK_MEMBERSHIP_UNPROVEN' });
  });

  it('rejects a tampered ordinal map instead of trusting a boolean callback', async () => {
    const { providers, ordinalMap } = fixture();
    const tampered = { ...ordinalMap, ordinalMapChecksum: 'f'.repeat(64) };
    const result = await resolveRevisionQualifiedShadowSourcesV1(request, {
      ...providers,
      loadSnapshot: async () => ({ ...fixture().providerSnapshot, ordinalMap: tampered }),
    });
    expect(result).toMatchObject({ status: 'UNAVAILABLE', reason: 'CANONICAL_OWNER_READ_FAILED' });
  });

  it('rejects request workspace mismatch and duplicate packet identity', async () => {
    const { providers } = fixture();
    await expect(resolveRevisionQualifiedShadowSourcesV1({
      ...request, workspaceRevision: `sha256:${'b'.repeat(64)}`,
    }, providers)).resolves.toMatchObject({ status: 'UNAVAILABLE' });
    await expect(resolveRevisionQualifiedShadowSourcesV1({
      ...request, packets: [...request.packets, ...request.packets],
    }, providers)).resolves.toMatchObject({ status: 'UNAVAILABLE', reason: 'DUPLICATE_PACKET_IDENTITY' });
  });

  it('rejects stale bytes and UTF-8 spans that split a multibyte character', async () => {
    const { providers, providerSnapshot } = fixture();
    const stale = await resolveRevisionQualifiedShadowSourcesV1(request, {
      ...providers, readSource: async () => new TextEncoder().encode('changed'),
    });
    expect(stale).toMatchObject({ status: 'UNAVAILABLE', reason: 'SOURCE_CONTENT_DIGEST_MISMATCH' });

    const binding = providerSnapshot.candidates[0]!;
    const split = {
      ...providerSnapshot,
      candidates: [{ ...binding, startByte: sourceBytes.indexOf(0xc3) + 1 }],
    };
    const invalidBoundary = await resolveRevisionQualifiedShadowSourcesV1(request, {
      ...providers, loadSnapshot: async () => split,
    });
    expect(invalidBoundary).toMatchObject({ status: 'UNAVAILABLE', reason: 'UTF8_SPAN_BOUNDARY_INVALID' });
  });

  it('requires the canonical source-binding receipt to match the reopened bytes and candidate', async () => {
    const { providers } = fixture();
    const unbound = await resolveRevisionQualifiedShadowSourcesV1(request, {
      ...providers,
      verifySourceBinding: async (candidate, sourceText) => ({
        ...(await providers.verifySourceBinding(candidate, sourceText)),
        sourceRevision: `sha256:${'f'.repeat(64)}`,
      }),
    });
    expect(unbound).toMatchObject({ status: 'UNAVAILABLE', reason: 'SOURCE_AUTHORITY_BINDING_MISMATCH' });
  });

  it('rejects missing or mismatched feature revisions without substituting producer revisions', async () => {
    const { providers } = fixture();
    const result = await resolveRevisionQualifiedShadowSourcesV1(request, {
      ...providers,
      loadSupplement: async () => ({
        packetKey: 'packet:one', retrievalFrequency: 0.2, executionUtility: 0.3,
        processFit: 0.4, featureRevision: 'producer:r1',
        producerRevisions: {
          retrievalFrequency: 'frequency:r1', executionUtility: 'utility:r1', processFit: 'process:r1',
        }, evidenceRefs: ['evidence:one'],
      }),
    });
    expect(result).toMatchObject({ status: 'UNAVAILABLE', reason: 'SUPPLEMENT_LINEAGE_MISSING' });
  });

  it('rejects three producer revisions with incorrect producer identities', async () => {
    const { providers } = fixture();
    const result = await resolveRevisionQualifiedShadowSourcesV1(request, {
      ...providers,
      loadSupplement: async () => ({
        packetKey: 'packet:one', retrievalFrequency: 0.2, executionUtility: 0.3,
        processFit: 0.4, featureRevision: 'features:r1',
        producerRevisions: {
          retrievalFrequency: 'frequency:r1', executionUtility: 'utility:r1', unrelated: 'other:r1',
        }, evidenceRefs: ['evidence:one'],
      }),
    });
    expect(result).toMatchObject({ status: 'UNAVAILABLE', reason: 'SUPPLEMENT_LINEAGE_MISSING' });
  });

  it.each([
    { retrievalFrequency: -0.01 },
    { executionUtility: 1.01 },
    { processFit: Number.POSITIVE_INFINITY },
    { producerRevisions: { retrievalFrequency: 'frequency:r1', executionUtility: 'utility:r1', processFit: '  ' } },
    { evidenceRefs: ['  '] },
  ])('rejects invalid supplement values and blank evidence before source verification', async (override) => {
    const { providers } = fixture();
    const original = await providers.loadSupplement({} as never) as Record<string, unknown>;
    const result = await resolveRevisionQualifiedShadowSourcesV1(request, {
      ...providers, loadSupplement: async () => ({ ...original, ...override }),
    });
    expect(result).toMatchObject({ status: 'UNAVAILABLE', reason: 'SUPPLEMENT_LINEAGE_MISSING' });
  });

  it('rejects non-finite live feature metrics', async () => {
    const { providers } = fixture();
    const result = await resolveRevisionQualifiedShadowSourcesV1(request, {
      ...providers,
      loadSupplement: async () => ({
        packetKey: 'packet:one', retrievalFrequency: Number.NaN, executionUtility: 0.3,
        processFit: 0.4, featureRevision: 'features:r1',
        producerRevisions: {
          retrievalFrequency: 'frequency:r1', executionUtility: 'utility:r1', processFit: 'process:r1',
        }, evidenceRefs: ['evidence:one'],
      }),
    });
    expect(result).toMatchObject({ status: 'UNAVAILABLE', reason: 'SUPPLEMENT_LINEAGE_MISSING' });
  });

  it('rejects incomplete profiles and bad profile checksums', async () => {
    const { providers, profile } = fixture();
    const noProfile = await resolveRevisionQualifiedShadowSourcesV1(request, {
      ...providers, loadProfile: async () => null,
    });
    expect(noProfile).toMatchObject({ status: 'UNAVAILABLE' });
    const tampered = await resolveRevisionQualifiedShadowSourcesV1(request, {
      ...providers, loadProfile: async () => ({ ...profile, checksum: 'f'.repeat(64) }),
    });
    expect(tampered).toMatchObject({ status: 'UNAVAILABLE', reason: 'PROFILE_INVALID' });
  });
});
