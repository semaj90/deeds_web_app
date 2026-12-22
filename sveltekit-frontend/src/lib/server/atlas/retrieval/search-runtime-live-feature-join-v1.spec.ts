import { describe, expect, it } from 'vitest';

import { createChunkRetrievalProfileV2 } from './chunk-retrieval-profile-v2.js';
import { createHash } from 'node:crypto';
import { buildWorkspaceRevisionRecordV1, buildWorkspaceSourceBindingsV1 } from '../identity/workspace-source-binding-v1.js';
import { buildRevisionAuthorityEnvelopeV1 } from '../identity/revision-authority-envelope-v1.js';
import { admitCurrentGraphFeatureSnapshotV1 } from '../graph/graph-feature-snapshot-contract-v1.js';
import { buildQualifiedSearchRuntimeFeatureBundleV1, createQualifiedSearchRuntimeScoreSourceV1 } from './search-runtime-qualified-feature-bundle-v1.js';
import {
  compileSearchRuntimeLiveFeatureJoinV1,
  type SearchRuntimeLiveFeatureSupplementV1,
} from './search-runtime-live-feature-join-v1.js';

const SHA_A = `sha256:${'a'.repeat(64)}`;
const SHA_B = `sha256:${'b'.repeat(64)}`;

function profile() {
  return createChunkRetrievalProfileV2({
    schemaVersion: 'atlas.chunk-retrieval-profile.v2',
    canonicalChunkId: 'chunk:canonical:one',
    chunkRowId: '11111111-1111-4111-8111-111111111111',
    packetKey: 'packet:one',
    repositoryId: 'repo:root',
    repositoryRelativePath: 'src/one.ts',
    sourceIdentityKey: 'repo:root:src/one.ts',
    sourceRef: 'src/one.ts',
    workspaceRevision: SHA_A,
    sourceRevision: SHA_B,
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
    domainTopic: {
      primaryDomain: 'retrieval',
      domainConfidence: 0.9,
    },
    topology: {
      pageRank: 0.6,
    },
    revisions: {
      featureRevision: 'features:r1',
      graphRevision: 'graph:r1',
      topologyRevision: 'topology:r1',
    },
    evidenceRefs: ['postgres:atlas_packet_chunk_lineage:packet:one'],
  });
}

function packet(overrides: Record<string, unknown> = {}) {
  return {
    chunk_id: '11111111-1111-4111-8111-111111111111',
    packet_key: 'packet:one',
    symbol_version_id: 'symbol-version:one',
    source_ref: 'src/one.ts',
    workspace_revision: SHA_A,
    source_revision: SHA_B,
    domain_class: 'retrieval',
    dense: { name: 'dense', score: 0.9, qdrant_point_id: 'q1', metric: 'cosine', confidence: 1 },
    lexical: { name: 'lexical', score: 0.8, matched_terms: ['one'], query_coverage: 1, confidence: 1 },
    ast: { name: 'ast', score: 0.7, confidence: 1 },
    authority: { name: 'authority', score: 0.6, confidence: 1 },
    metadata: { name: 'metadata', score: 0.5, matched_tags: [], domain: 'retrieval', confidence: 1 },
    recency: { name: 'recency', score: 0.4, confidence: 1 },
    retrieval_score: 0.9,
    fusion_score: 0.88,
    fusion_rank: 1,
    ...overrides,
  } as any;
}

const supplement: SearchRuntimeLiveFeatureSupplementV1 = {
  packetKey: 'packet:one',
  chunkRowId: '11111111-1111-4111-8111-111111111111', sourceRevision: SHA_B, workspaceRevision: SHA_A, requestId: 'request:one',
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
};

function baseInput() {
  return {
    requestId: 'request:one',
    policyRevision: 'policy:r1',
    workspaceRevision: SHA_A,
    representationRevision: 'semantic_768:r1',
    candidateSnapshotRevision: 'snapshot:r1',
    producerRevision: 'live-feature-join:r1',
    taskKind: 'DEBUG',
    response: {
      packets: [packet()],
      provenance: { readOnly: true },
    },
    profiles: [profile()],
    supplements: [supplement],
  } as const;
}

describe('SearchRuntime live feature join v1', () => {
  it('refuses incomplete producer revisions and blank evidence at the runtime boundary', () => {
    const incomplete = { ...supplement, producerRevisions: { retrievalFrequency: 'hotness:r1' } } as SearchRuntimeLiveFeatureSupplementV1;
    expect(compileSearchRuntimeLiveFeatureJoinV1({ ...baseInput(), supplements: [incomplete] }).rejections)
      .toEqual(expect.arrayContaining([expect.objectContaining({ code: 'SUPPLEMENT_PRODUCER_REVISION_MISSING' })]));
    expect(compileSearchRuntimeLiveFeatureJoinV1({ ...baseInput(), supplements: [{ ...supplement, evidenceRefs: [' '] }] }).rejections)
      .toEqual(expect.arrayContaining([expect.objectContaining({ code: 'SUPPLEMENT_EVIDENCE_MISSING' })]));
  });
  it('seals the same ordinal map for a qualified scoring bundle and blocks incomplete joins', async () => {
    const contentDigest = createHash('sha256').update('source').digest('hex');
    const entry = { sourceRef: 'src/one.ts', sourceRevision: `sha256:${contentDigest}`, contentDigest,
      byteLength: 6, gitBlobOid: 'c'.repeat(40) };
    const { record, entries } = buildWorkspaceRevisionRecordV1({ repositoryId: 'repo:root', gitObjectFormat: 'sha1',
      baseCommitOid: 'a'.repeat(40), baseTreeOid: 'b'.repeat(40), dirty: false, entries: [entry],
      generatedAt: '2026-09-02T00:00:00.000Z', producerRevision: 'fixture' });
    const bindings = buildWorkspaceSourceBindingsV1({ record, entries, trackedAtBaseCommit: new Map(),
      dirtyRelativeToBaseCommit: new Map(), producerRevision: 'fixture' });
    const revisionAuthority = buildRevisionAuthorityEnvelopeV1({ record, bindings });
    const { checksum: _checksum, ...draft } = profile();
    const p = createChunkRetrievalProfileV2({ ...draft, workspaceRevision: record.workspaceRevision, sourceRevision: entry.sourceRevision });
    const input = { ...baseInput(), workspaceRevision: record.workspaceRevision,
      response: { packets: [packet({ workspace_revision: record.workspaceRevision, source_revision: entry.sourceRevision })], provenance: { readOnly: true } },
      profiles: [p], supplements: [{ ...supplement, workspaceRevision: record.workspaceRevision, sourceRevision: entry.sourceRevision }] };
    expect(compileSearchRuntimeLiveFeatureJoinV1(input)).toMatchObject({ status: 'ADMITTED', acceptedCount: 1, rejections: [] });
    const bundle = buildQualifiedSearchRuntimeFeatureBundleV1({ join: input, revisionAuthority });
    expect(bundle?.ordinalMap.ordinalMapChecksum).toBe(bundle?.snapshot.ordinalMapChecksum);
    expect(bundle?.candidateCount).toBe(1);
    if (!bundle) throw new Error('BUNDLE_REQUIRED');
    const graphAdmission = admitCurrentGraphFeatureSnapshotV1({
      workspaceRevision: record.workspaceRevision, graphRevision: 'graph:r1',
      ordinalMapChecksum: bundle.ordinalMap.ordinalMapChecksum, graphManifestStatus: 'SEALED_CURRENT',
      projectionBinding: { projectionRevision: 'projection:r1', nodeTableHash: 'nodes:r1', edgeTableHash: 'edges:r1' },
      expectedPacketKeys: ['packet:one'], rows: [{ packetKey: 'packet:one', graphNodeKey: 'node:one',
        sourceRef: p.sourceRef, sourceRevision: p.sourceRevision, graphRevision: 'graph:r1', pagerank: 0.37,
        personalizedPageRank: null, communityId: null, algorithmRevisions: ['pagerank:r1'] }],
    });
    const graphJoin = { ...input, ordinalMap: bundle.ordinalMap, graphAdmission };
    expect(compileSearchRuntimeLiveFeatureJoinV1(graphJoin).qasRows[0]?.features.graphAuthority).toBe(0.37);
    expect(() => compileSearchRuntimeLiveFeatureJoinV1({ ...graphJoin, graphAdmission: {
      ...graphAdmission, rows: graphAdmission.rows.map(row => ({ ...row, sourceRevision: 'stale' })),
    } })).toThrow('ACE_GRAPH_FEATURE_SOURCE_IDENTITY_MISMATCH');
    const { requestId, workspaceRevision, response: _response, ...evidence } = input;
    const source = createQualifiedSearchRuntimeScoreSourceV1({ manifest: null,
      readEvidence: async () => ({ join: evidence, revisionAuthority }) });
    const scope = { requestId, workspaceRevision, actorId: 'actor', workspaceId: 'workspace',
      readOnly: true, candidates: [...input.response.packets] };
    expect((await source.resolve(scope))?.ordinalMapChecksum).toBe(bundle?.ordinalMapChecksum);
    expect(await source.resolve({ ...scope, readOnly: false })).toBeNull();
    await expect(source.resolve({ ...scope, workspaceRevision: 'stale' })).rejects.toThrow('SCORE_SOURCE_AUTHORITY_SCOPE_MISMATCH');
    expect(buildQualifiedSearchRuntimeFeatureBundleV1({ join: { ...input, supplements: [] }, revisionAuthority })).toBeNull();
  });
  it('resolves only the actual runtime candidates through the server evidence owner', async () => {
    const input = baseInput();
    const source = createQualifiedSearchRuntimeScoreSourceV1({ manifest: null,
      readEvidence: async () => null });
    expect(await source.resolve({ requestId: input.requestId, actorId: 'actor', workspaceId: 'workspace',
      workspaceRevision: input.workspaceRevision, readOnly: true, candidates: [...input.response.packets] })).toBeNull();
  });
  it.each(['chunkRowId', 'sourceRevision', 'workspaceRevision', 'requestId'] as const)('rejects a stale supplement %s', (field) => {
    const result = compileSearchRuntimeLiveFeatureJoinV1({ ...baseInput(), supplements: [{ ...supplement, [field]: 'other' }] });
    expect(result.status).toBe('BLOCKED');
    expect(result.rejections).toEqual(expect.arrayContaining([expect.objectContaining({ code: 'SUPPLEMENT_IDENTITY_MISMATCH' })]));
  });
  it('materializes the existing candidate snapshot and columnar matrix only from revision-qualified owners', () => {
    const result = compileSearchRuntimeLiveFeatureJoinV1(baseInput());

    expect(result.status).toBe('ADMITTED');
    expect(result.rejections).toEqual([]);
    expect(result.acceptedCount).toBe(1);
    expect(result.snapshot?.rowCount).toBe(1);
    const row = result.snapshot?.rows[0];
    expect(row).toMatchObject({
      canonicalId: 'symbol-version:one',
      packetKey: 'packet:one',
      workspaceRevision: SHA_A,
      sourceRevision: SHA_B,
      graphRevision: 'graph:r1',
      semanticRevision: 'semantic_768:r1',
      featureRevision: 'features:r1',
    });
    expect(row?.semanticRelevance).toBeCloseTo(0.9, 5);
    expect(row?.lexicalRelevance).toBeCloseTo(0.8, 5);
    expect(row?.astAffinity).toBeCloseTo(0.7, 5);
    expect(row?.graphAuthority).toBeNull(); // No admitted graph receipt was supplied.
    expect(result.qasRows[0]?.features.graphAuthority).toBeNull(); // Router authority is not PageRank.
    expect(row?.laneMask).not.toContain('graph');
    expect(row?.domainAffinity).toBeCloseTo(0.5, 5);
    expect(row?.executionUtility).toBeCloseTo(0.2, 5);
    expect(row?.memoryUtility).toBeCloseTo(0.3, 5);
    expect(result.columnar?.rowCount).toBe(1);
    expect(result.columnar?.featureCount).toBe(12);
    expect(result.writesPerformed).toBe(false);
    expect(result.canonicalAuthority).toBe(false);
    expect(result.rankingPromotion).toBe(false);
  });

  it('fails closed when a required supplemental producer is absent', () => {
    const input = baseInput();
    const result = compileSearchRuntimeLiveFeatureJoinV1({
      ...input,
      supplements: [],
    });

    expect(result.status).toBe('BLOCKED');
    expect(result.snapshot).toBeNull();
    expect(result.columnar).toBeNull();
    expect(result.rejections).toEqual([
      expect.objectContaining({
        packetKey: 'packet:one',
        code: 'SUPPLEMENT_MISSING',
      }),
    ]);
  });

  it('requires runtime identity and revisions instead of deriving them from the chunk profile', () => {
    const input = baseInput();
    const cases = [
      ['packet_key', undefined, 'RUNTIME_PACKET_IDENTITY_MISSING'],
      ['source_ref', undefined, 'RUNTIME_SOURCE_REF_MISSING'],
      ['workspace_revision', undefined, 'RUNTIME_WORKSPACE_REVISION_MISSING'],
      ['source_revision', undefined, 'RUNTIME_SOURCE_REVISION_MISSING'],
    ] as const;

    for (const [field, value, code] of cases) {
      const result = compileSearchRuntimeLiveFeatureJoinV1({
        ...input,
        response: {
          ...input.response,
          packets: [packet({ [field]: value })],
        },
      });
      expect(result.status, field).toBe('BLOCKED');
      expect(result.snapshot, field).toBeNull();
      expect(result.rejections.map((rejection) => rejection.code), field).toContain(code);
    }
  });

  it('fails closed when SearchRuntime did not prove read-only execution', () => {
    const input = baseInput();
    const result = compileSearchRuntimeLiveFeatureJoinV1({
      ...input,
      response: {
        ...input.response,
        provenance: { readOnly: false },
      } as any,
    });

    expect(result.status).toBe('BLOCKED');
    expect(result.rejections[0]?.code).toBe('SEARCH_RUNTIME_NOT_READ_ONLY');
    expect(result.snapshot).toBeNull();
  });

  it('rejects duplicate profile and supplement keys instead of selecting by array order', () => {
    const input = baseInput();
    const duplicateProfile = compileSearchRuntimeLiveFeatureJoinV1({
      ...input,
      profiles: [profile(), profile()],
    });
    expect(duplicateProfile.status).toBe('BLOCKED');
    expect(duplicateProfile.snapshot).toBeNull();
    expect(duplicateProfile.rejections.map((rejection) => rejection.code)).toContain('DUPLICATE_PROFILE_FOR_CHUNK');

    const duplicateSupplement = compileSearchRuntimeLiveFeatureJoinV1({
      ...input,
      supplements: [supplement, { ...supplement, executionUtility: 0.99 }],
    });
    expect(duplicateSupplement.status).toBe('BLOCKED');
    expect(duplicateSupplement.snapshot).toBeNull();
    expect(duplicateSupplement.rejections.map((rejection) => rejection.code)).toContain('DUPLICATE_SUPPLEMENT_FOR_PACKET');
  });

  it('does not zero-fill missing query-time feature evidence', () => {
    const input = baseInput();
    const result = compileSearchRuntimeLiveFeatureJoinV1({
      ...input,
      response: {
        ...input.response,
        packets: [packet({ ast: undefined })],
      },
    });

    expect(result.status).toBe('BLOCKED');
    expect(result.rejections[0]).toMatchObject({
      packetKey: 'packet:one',
      code: 'INCOMPLETE_QUERY_FEATURES',
      missingFeatures: ['ast_signal'],
    });
    expect(result.snapshot).toBeNull();
  });
});
