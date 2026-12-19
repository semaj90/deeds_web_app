import { describe, expect, it } from 'vitest';
import { assessCandidateFeatureCoverageV1 } from './candidate-feature-columnar-v1.js';

import { materializeCandidateOrdinalMap } from './canonical-candidate-v1.js';
import { materializeCandidateFeatureSnapshot } from './candidate-feature-snapshot-v1.js';
import {
  CANDIDATE_LANE_BITS,
  CANDIDATE_SCALAR_FEATURES,
  deriveCandidateFeatureNullDispositionV1,
  materializeCandidateFeatureColumnar,
} from './candidate-feature-columnar-v1.js';

function fixtureData() {
  const ordinalMap = materializeCandidateOrdinalMap({
    candidateSnapshotRevision: 'candidate-snapshot:v1',
    workspaceRevision: 'workspace:v1',
    producerRevision: 'ordinal-map:test',
    candidates: [
      {
        canonicalId: 'candidate:b',
        packetKey: 'packet:b',
        treeNodeId: 'tree:b',
        symbolVersionId: 'symbol:b',
        workspaceRevision: 'workspace:v1',
        sourceRevision: 'source:b',
        graphRevision: 'graph:v1',
        semanticRevision: 'semantic:v1',
        degradedIdentity: false,
        evidenceRefs: ['evidence:b'],
      },
      {
        canonicalId: 'candidate:a',
        packetKey: 'packet:a',
        treeNodeId: 'tree:a',
        symbolVersionId: 'symbol:a',
        workspaceRevision: 'workspace:v1',
        sourceRevision: 'source:a',
        graphRevision: 'graph:v1',
        semanticRevision: 'semantic:v1',
        degradedIdentity: false,
        evidenceRefs: ['evidence:a'],
      },
    ],
  });

  const snapshot = materializeCandidateFeatureSnapshot({
    ordinalMap,
    featureRevision: 'features:v1',
    producerRevision: 'feature-snapshot:test',
    rows: [
      {
        schema: 'atlas.candidate-feature-row.v1',
        candidateOrdinal: 1,
        canonicalId: 'candidate:b',
        packetKey: 'packet:b',
        treeNodeId: 'tree:b',
        symbolVersionId: 'symbol:b',
        workspaceRevision: 'workspace:v1',
        sourceRevision: 'source:b',
        graphRevision: 'graph:v1',
        semanticRevision: 'semantic:v1',
        featureRevision: 'features:v1',
        semanticRelevance: 0.75,
        lexicalRelevance: 0,
        astAffinity: null,
        graphAuthority: 0.4,
        personalizedPageRank: null,
        communityAffinity: null,
        manifold4OrientationSimilarity: null,
        crossEncoderRawScore: null,
        crossEncoderCalibratedScore: null,
        crossEncoderAvailable: false,
        domainAffinity: null,
        executionUtility: null,
        memoryUtility: null,
        laneMask: ['semantic', 'lexical', 'graph'],
        degradedIdentity: false,
        evidenceRefs: ['evidence:b'],
      },
      {
        schema: 'atlas.candidate-feature-row.v1',
        candidateOrdinal: 0,
        canonicalId: 'candidate:a',
        packetKey: 'packet:a',
        treeNodeId: 'tree:a',
        symbolVersionId: 'symbol:a',
        workspaceRevision: 'workspace:v1',
        sourceRevision: 'source:a',
        graphRevision: 'graph:v1',
        semanticRevision: 'semantic:v1',
        featureRevision: 'features:v1',
        semanticRelevance: 1,
        lexicalRelevance: null,
        astAffinity: 0.25,
        graphAuthority: null,
        personalizedPageRank: null,
        communityAffinity: null,
        manifold4OrientationSimilarity: null,
        crossEncoderRawScore: null,
        crossEncoderCalibratedScore: null,
        crossEncoderAvailable: false,
        domainAffinity: 0.5,
        executionUtility: null,
        memoryUtility: 0,
        laneMask: ['semantic', 'ast', 'domain', 'memory'],
        degradedIdentity: false,
        evidenceRefs: ['evidence:a'],
      },
    ],
  });
  return { ordinalMap, snapshot };
}

function fixtureSnapshot() {
  return fixtureData().snapshot;
}

describe('CandidateFeatureColumnarV1', () => {
  it('derives null causes without confusing null with observed zero', () => {
    const { ordinalMap, snapshot } = fixtureData();
    const report = deriveCandidateFeatureNullDispositionV1({
      ordinalMap,
      snapshot,
      producerRevision: 'null-disposition:test',
      nullCausesByOrdinalFeature: {
        '0:lexicalRelevance': 'PRODUCER_ABSENT',
        '1:astAffinity': 'EXACT_JOIN_FAILED',
      },
    });

    const lexical = report.features.find((feature) => feature.featureName === 'lexicalRelevance')!;
    expect(lexical).toMatchObject({
      candidateDenominator: 2,
      observedZeroCount: 1,
      nullCount: 1,
      nullCauseCounts: { PRODUCER_ABSENT: 1, CAUSE_UNATTRIBUTED: 0 },
    });
    expect(report.rows.find((row) => row.candidateOrdinal === 0 && row.featureName === 'lexicalRelevance'))
      .toMatchObject({ disposition: 'NULL', value: null, nullCause: 'PRODUCER_ABSENT' });
    expect(report.rows.find((row) => row.candidateOrdinal === 1 && row.featureName === 'lexicalRelevance'))
      .toMatchObject({ disposition: 'OBSERVED_ZERO', value: 0, nullCause: null });
    expect(report.identityAuthority).toBe(false);
    expect(report.writesPerformed).toBe(false);
  });

  it('rejects null cause claims for observed cells and mismatched ordinal maps', () => {
    const { ordinalMap, snapshot } = fixtureData();
    expect(() => deriveCandidateFeatureNullDispositionV1({
      ordinalMap,
      snapshot,
      producerRevision: 'null-disposition:test',
      nullCausesByOrdinalFeature: { '1:lexicalRelevance': 'SOURCE_NULL' },
    })).toThrow('FEATURE_NULL_REPORT_CAUSE_NOT_FOR_NULL_CELL');

    const otherMap = materializeCandidateOrdinalMap({
      candidateSnapshotRevision: 'other-snapshot',
      workspaceRevision: 'workspace:v1',
      producerRevision: 'other-map:test',
      candidates: ordinalMap.candidates.map((candidate) => ({
        canonicalId: candidate.canonicalId,
        packetKey: candidate.packetKey,
        sourceRef: candidate.sourceRef,
        treeNodeId: candidate.treeNodeId,
        symbolVersionId: candidate.symbolVersionId,
        workspaceRevision: candidate.workspaceRevision,
        sourceRevision: candidate.sourceRevision,
        graphRevision: candidate.graphRevision,
        semanticRevision: candidate.semanticRevision,
        degradedIdentity: candidate.degradedIdentity,
        evidenceRefs: candidate.evidenceRefs,
        representationBindings: candidate.representationBindings,
      })),
    });
    expect(() => deriveCandidateFeatureNullDispositionV1({
      ordinalMap: otherMap,
      snapshot,
      producerRevision: 'null-disposition:test',
    })).toThrow('FEATURE_NULL_REPORT_ORDINAL_MAP_BINDING_MISMATCH');
  });

  it('compiles logical rows into deterministic portable columnar buffers', () => {
    const snapshot = fixtureSnapshot();
    const a = materializeCandidateFeatureColumnar({ snapshot, producerRevision: 'columnar:test' });
    const b = materializeCandidateFeatureColumnar({ snapshot, producerRevision: 'columnar:test' });

    expect(a).toEqual(b);
    expect(a.candidateOrdinals).toEqual([0, 1]);
    expect(a.canonicalIds).toEqual(['candidate:a', 'candidate:b']);
    expect(a.featureCount).toBe(CANDIDATE_SCALAR_FEATURES.length);
    expect(a.featureValues).toHaveLength(2 * CANDIDATE_SCALAR_FEATURES.length);
    expect(a.featurePresence).toHaveLength(a.featureValues.length);
    expect(a.byteOrder).toBe('little-endian');
    expect(a.featureDtype).toBe('float32');
    expect(a.logicalRowsOnly).toBe(true);
    expect(a.identityAuthority).toBe(false);
  });

  it('measures challenger coverage using presence rather than numeric zero', () => {
    const columnar = materializeCandidateFeatureColumnar({ snapshot: fixtureSnapshot(), producerRevision: 'columnar:test' });
    const report = assessCandidateFeatureCoverageV1(columnar);
    expect(report.rows[0].present).toBe(columnar.featurePresence.slice(0, columnar.featureCount).reduce<number>((a, b) => a + b, 0));
    expect(report.rows[0].coverage).toBe(report.rows[0].present / columnar.featureCount);
    expect(assessCandidateFeatureCoverageV1(columnar, 1).eligible).toBe(false);
    expect(() => assessCandidateFeatureCoverageV1(columnar, 1.1)).toThrow('COVERAGE_INPUT_INVALID');
    expect(() => assessCandidateFeatureCoverageV1({ ...columnar, featurePresence: columnar.featurePresence.map(() => 1) })).toThrow('COVERAGE_CHECKSUM_MISMATCH');
    expect(() => assessCandidateFeatureCoverageV1({ ...columnar, canonicalIds: columnar.canonicalIds.map(() => 'substituted') })).toThrow('COVERAGE_CHECKSUM_MISMATCH');
    expect(() => assessCandidateFeatureCoverageV1({ ...columnar, sourceRevisions: columnar.sourceRevisions.map(() => 'stale') })).toThrow('COVERAGE_CHECKSUM_MISMATCH');
  });

  it('distinguishes a real numeric zero from missing evidence', () => {
    const columnar = materializeCandidateFeatureColumnar({
      snapshot: fixtureSnapshot(),
      producerRevision: 'columnar:test',
    });
    const lexicalIndex = CANDIDATE_SCALAR_FEATURES.indexOf('lexicalRelevance');
    const memoryIndex = CANDIDATE_SCALAR_FEATURES.indexOf('memoryUtility');
    const width = CANDIDATE_SCALAR_FEATURES.length;

    // candidate:a lexical is missing, but memoryUtility is an actual numeric zero.
    expect(columnar.featureValues[lexicalIndex]).toBe(0);
    expect(columnar.featurePresence[lexicalIndex]).toBe(0);
    expect(columnar.featureValues[memoryIndex]).toBe(0);
    expect(columnar.featurePresence[memoryIndex]).toBe(1);

    // candidate:b lexical is an actual numeric zero.
    expect(columnar.featureValues[width + lexicalIndex]).toBe(0);
    expect(columnar.featurePresence[width + lexicalIndex]).toBe(1);
  });

  it('encodes lane membership as a stable uint16 bit mask', () => {
    const columnar = materializeCandidateFeatureColumnar({
      snapshot: fixtureSnapshot(),
      producerRevision: 'columnar:test',
    });

    expect(columnar.laneMaskU16[0]).toBe(
      CANDIDATE_LANE_BITS.semantic |
      CANDIDATE_LANE_BITS.ast |
      CANDIDATE_LANE_BITS.domain |
      CANDIDATE_LANE_BITS.memory,
    );
    expect(columnar.laneMaskU16[1]).toBe(
      CANDIDATE_LANE_BITS.semantic |
      CANDIDATE_LANE_BITS.lexical |
      CANDIDATE_LANE_BITS.graph,
    );
  });

  it('fails before physical materialization when the logical snapshot checksum is tampered', () => {
    const snapshot = fixtureSnapshot();
    const tampered = {
      ...snapshot,
      rows: snapshot.rows.map((row, index) => index === 0 ? { ...row, semanticRelevance: 0.123 } : row),
    };

    expect(() => materializeCandidateFeatureColumnar({
      snapshot: tampered,
      producerRevision: 'columnar:test',
    })).toThrow(/FEATURE_SNAPSHOT_CHECKSUM_MISMATCH/);
  });
});
