import { describe, expect, it } from 'vitest';
import { CANDIDATE_FEATURE_NAMES } from '../contracts/feature-extraction-v1.js';
import { createNaryFactProposalV1 } from '../graph/nary-fact-proposal-v1.js';
import {
  bindEvidenceToCandidateFeatureTileV1,
  buildCandidateFeatureTileV1,
} from './candidate-feature-tile-v1.js';
import { adaptProfilesToCandidateFeatureMatrixV1 } from '../../retrieval/candidate-feature-matrix-adapter-v1.js';
import type { ChunkRetrievalProfileV1 } from '../../retrieval/chunk-retrieval-profile-v1.js';
import { materializeCandidateOrdinalMap } from '../features/canonical-candidate-v1.js';

function profile(packetKey: string, sourceRevision = 'sha256:source-a'): ChunkRetrievalProfileV1 {
  return {
    canonicalChunkId: `chunk:${packetKey}`,
    packetKey,
    repositoryId: 'repo:root',
    repositoryRelativePath: `src/${packetKey}.ts`,
    sourceRef: `src/${packetKey}.ts`,
    workspaceRevision: 'sha256:workspace-a',
    sourceRevision,
    keywords: ['retrieval'],
    identifiers: ['run'],
    nouns: [],
    astPath: [],
    calls: [],
    imports: [],
    exports: [],
    semanticTags: ['code'],
    embeddingRepresentation: 'semantic_768',
    primaryDomain: 'retrieval',
    domainConfidence: 0.9,
    topicIds: [],
    conceptIds: [],
    entityIds: [],
    ontologyTupleIds: [],
    featureRevision: 'features:v1',
  };
}

function adapter() {
  const profiles = [profile('a'), profile('b'), profile('c')];
  return adaptProfilesToCandidateFeatureMatrixV1({
    profiles,
    ordinalMap: materializeCandidateOrdinalMap({
      candidateSnapshotRevision: 'snapshot:tile-fixture-v1',
      workspaceRevision: 'sha256:workspace-a',
      producerRevision: 'fixture:tile-ordinal-map-v1',
      candidates: profiles.map((candidate) => ({
        canonicalId: `canonical:${candidate.packetKey}`,
        packetKey: candidate.packetKey,
        sourceRef: candidate.sourceRef,
        treeNodeId: null,
        symbolVersionId: null,
        workspaceRevision: candidate.workspaceRevision,
        sourceRevision: candidate.sourceRevision,
        graphRevision: null,
        semanticRevision: null,
        degradedIdentity: false,
        evidenceRefs: [],
        representationBindings: [],
      })),
    }),
    executorProvenance: [{ executor: 'fixture', executorRevision: 'fixture:v1' }],
  });
}

const featureNames = CANDIDATE_FEATURE_NAMES.slice(0, 16);

describe('CandidateFeatureTileV1', () => {
  it('binds canonical packet evidence through explicit chunk lineage and rejects stale bindings', () => {
    const tile = buildCandidateFeatureTileV1({ adapter: adapter(), candidateOrdinals: [0], featureNames });
    const proposal = createNaryFactProposalV1({ sourceRef: 'src/a.ts', sourceRevision: 'sha256:source-a',
      workspaceRevision: 'sha256:workspace-a', packetKey: 'canonical:packet', graphRevision: 'graph:v1',
      producerRevision: 'test:v1', predicate: 'IMPLEMENTS', admission: 'ADMITTED',
      participants: [{ canonicalId: 'a', role: 'subject', entityType: 'symbol' },
        { canonicalId: 'b', role: 'object', entityType: 'symbol' },
        { canonicalId: 'c', role: 'evidence', entityType: 'packet' }], evidenceRefs: ['ev:1'] });
    const binding = { packetKey: 'a', canonicalPacketKey: 'canonical:packet', chunkRowId: 'chunk:1',
      sourceRef: 'src/a.ts', sourceRevision: 'sha256:source-a', workspaceRevision: 'sha256:workspace-a',
      evidenceRefs: ['lineage:1'] };
    const bound = bindEvidenceToCandidateFeatureTileV1({ tile, naryProposals: [proposal], packetBindings: [binding] });
    expect(bound.rowBindings[0]?.naryProposalChecksums).toEqual([proposal.proposalChecksum]);
    expect(() => bindEvidenceToCandidateFeatureTileV1({ tile, naryProposals: [proposal],
      packetBindings: [{ ...binding, sourceRevision: 'stale' }] })).toThrow('TILE_EVIDENCE_PACKET_BINDING_INVALID');
    expect(bindEvidenceToCandidateFeatureTileV1({ tile, naryProposals: [proposal], packetBindings: [] })
      .rowBindings[0]?.naryProposalChecksums).toEqual([]);
  });
  it('projects explicitly ordered rows and columns from the canonical matrix', () => {
    const source = adapter();
    const tile = buildCandidateFeatureTileV1({ adapter: source, candidateOrdinals: [0, 2], featureNames });

    expect(tile.shape).toEqual([2, 16]);
    expect(tile.identities.map((identity) => identity.packetKey)).toEqual(['a', 'c']);
    expect(tile.candidateOrdinals).toEqual([0, 2]);
    expect(tile.featureNames).toEqual(featureNames);
    expect(tile.canonicalAuthority).toBe(false);
    expect(tile.writesPerformed).toBe(false);
    expect(tile.rankingPromotion).toBe(false);
    expect(tile.tileChecksum).toMatch(/^sha256:[a-f0-9]{64}$/);
  });

  it('preserves missingness through the source presence mask', () => {
    const tile = buildCandidateFeatureTileV1({ adapter: adapter(), candidateOrdinals: [0], featureNames });
    expect(tile.featureValues[0]).toBe(0);
    expect(tile.presenceMask[0]).toBe(0);
  });

  it('replays deterministically and rejects unstable mappings', () => {
    const source = adapter();
    const input = { adapter: source, candidateOrdinals: [0, 1], featureNames };
    expect(buildCandidateFeatureTileV1(input).tileChecksum).toBe(buildCandidateFeatureTileV1(input).tileChecksum);
    expect(() => buildCandidateFeatureTileV1({ ...input, candidateOrdinals: [1, 0] })).toThrow('ORDINALS_MUST_BE_VALID_ASCENDING');
    const reordered = buildCandidateFeatureTileV1({
      ...input,
      featureNames: [...featureNames.slice(1), featureNames[0]!],
    });
    expect(reordered.featureCrosswalkChecksum).not.toBe(buildCandidateFeatureTileV1(input).featureCrosswalkChecksum);
    expect(() => buildCandidateFeatureTileV1({ ...input, featureNames: [...featureNames.slice(0, 15), 'not_a_feature'] })).toThrow('UNKNOWN_FEATURE');
    expect(() => buildCandidateFeatureTileV1({ ...input, featureNames: [...featureNames.slice(0, 15), featureNames[0]!] })).toThrow('DUPLICATE_FEATURE');
  });

  it('binds checksum-verified n-ary proposals and taxonomy domains onto feature tiles and fails closed on stale/tampered evidence', () => {
    const source = adapter();
    const tile = buildCandidateFeatureTileV1({ adapter: source, candidateOrdinals: [0, 2], featureNames });

    const validProposal = createNaryFactProposalV1({
      sourceRef: 'src/a.ts',
      sourceRevision: 'sha256:source-a',
      workspaceRevision: 'sha256:workspace-a',
      packetKey: 'a',
      graphRevision: 'graph:v1',
      producerRevision: 'tile-test:v1',
      predicate: 'IMPLEMENTS',
      participants: [
        { canonicalId: 'sym:a', role: 'subject', entityType: 'symbol' },
        { canonicalId: 'iface:b', role: 'object', entityType: 'symbol' },
        { canonicalId: 'pkt:a', role: 'evidence', entityType: 'packet' },
      ],
      evidenceRefs: ['ev:1'],
      admission: 'PROPOSED',
    });

    const bound = bindEvidenceToCandidateFeatureTileV1({
      tile,
      naryProposals: [validProposal],
      taxonomyDomainByPacketKey: { a: 'retrieval', c: 'graph' },
    });

    expect(bound.schema).toBe('atlas.evidence-qualified-feature-tile.v1');
    expect(bound.canonicalAuthority).toBe(false);
    expect(bound.writesPerformed).toBe(false);
    expect(bound.rowBindings).toEqual([
      {
        packetKey: 'a',
        candidateOrdinal: 0,
        taxonomyDomainId: 'retrieval',
        naryProposalChecksums: [validProposal.proposalChecksum],
      },
      {
        packetKey: 'c',
        candidateOrdinal: 2,
        taxonomyDomainId: 'graph',
        naryProposalChecksums: [],
      },
    ]);
    expect(bound.evidenceBindingChecksum).toMatch(/^sha256:[a-f0-9]{64}$/);

    // Tampered checksum -> fail closed
    expect(() =>
      bindEvidenceToCandidateFeatureTileV1({
        tile,
        naryProposals: [{ ...validProposal, proposalChecksum: '0'.repeat(64) }],
      })
    ).toThrow('TILE_EVIDENCE_CHECKSUM_INVALID');

    // Workspace revision mismatch -> fail closed
    const wrongWs = createNaryFactProposalV1({
      sourceRef: 'src/a.ts',
      sourceRevision: 'sha256:source-a',
      workspaceRevision: 'sha256:workspace-stale',
      packetKey: 'a',
      graphRevision: 'graph:v1',
      producerRevision: 'tile-test:v1',
      predicate: 'IMPLEMENTS',
      participants: [
        { canonicalId: 'sym:a', role: 'subject', entityType: 'symbol' },
        { canonicalId: 'iface:b', role: 'object', entityType: 'symbol' },
        { canonicalId: 'pkt:a', role: 'evidence', entityType: 'packet' },
      ],
      evidenceRefs: ['ev:1'],
      admission: 'PROPOSED',
    });
    expect(() =>
      bindEvidenceToCandidateFeatureTileV1({ tile, naryProposals: [wrongWs] })
    ).toThrow('TILE_EVIDENCE_WORKSPACE_REVISION_MISMATCH');

    // Source revision mismatch -> fail closed
    const wrongSrc = createNaryFactProposalV1({
      sourceRef: 'src/a.ts',
      sourceRevision: 'sha256:source-stale',
      workspaceRevision: 'sha256:workspace-a',
      packetKey: 'a',
      graphRevision: 'graph:v1',
      producerRevision: 'tile-test:v1',
      predicate: 'IMPLEMENTS',
      participants: [
        { canonicalId: 'sym:a', role: 'subject', entityType: 'symbol' },
        { canonicalId: 'iface:b', role: 'object', entityType: 'symbol' },
        { canonicalId: 'pkt:a', role: 'evidence', entityType: 'packet' },
      ],
      evidenceRefs: ['ev:1'],
      admission: 'PROPOSED',
    });
    expect(() =>
      bindEvidenceToCandidateFeatureTileV1({ tile, naryProposals: [wrongSrc] })
    ).toThrow('TILE_EVIDENCE_SOURCE_REVISION_MISMATCH');
  });
});
