import { describe, expect, it } from 'vitest';
import { candidateFeatureSnapshotChecksum } from '../features/candidate-feature-snapshot-v1.js';
import { materializeCandidateOrdinalMap } from '../features/canonical-candidate-v1.js';
import { CANDIDATE_SCALAR_FEATURES } from '../features/candidate-feature-columnar-v1.js';
import {
  buildXgboostFeatureProjectionV2,
  materializeXgboostFeatureProjectionV2,
} from './xgboost-feature-projection-v2.js';

function ordinalMap(overrides: Record<string, unknown> = {}) {
  return materializeCandidateOrdinalMap({
    candidateSnapshotRevision: 'snapshot:1',
    workspaceRevision: 'workspace:1',
    producerRevision: 'ordinal-producer:1',
    candidates: [{
      canonicalId: 'candidate:0',
      packetKey: 'packet:0',
      sourceRef: 'src/0.ts',
      treeNodeId: null,
      symbolVersionId: null,
      workspaceRevision: 'workspace:1',
      sourceRevision: 'source:1',
      graphRevision: 'graph:1',
      semanticRevision: 'semantic:1',
      degradedIdentity: false,
      evidenceRefs: ['evidence:0'],
      representationBindings: [],
      ...overrides,
    }],
  });
}

function snapshot(overrides: Record<string, unknown> = {}, map = ordinalMap()) {
  const row: Record<string, unknown> = {
    schema: 'atlas.candidate-feature-row.v1',
    candidateOrdinal: 0,
    canonicalId: 'candidate:0',
    packetKey: 'packet:0',
    sourceRef: 'src/0.ts',
    treeNodeId: null,
    symbolVersionId: null,
    workspaceRevision: 'workspace:1',
    sourceRevision: 'source:1',
    graphRevision: 'graph:1',
    semanticRevision: 'semantic:1',
    featureRevision: 'features:1',
    representationBindings: [],
    crossEncoderAvailable: true,
    laneMask: ['semantic'],
    degradedIdentity: false,
    evidenceRefs: ['evidence:0'],
  };
  for (const feature of CANDIDATE_SCALAR_FEATURES) row[feature] = 0.5;
  Object.assign(row, overrides);
  const payload = {
    candidateSnapshotRevision: 'snapshot:1',
    ordinalMapChecksum: map.ordinalMapChecksum,
    workspaceRevision: 'workspace:1',
    featureRevision: 'features:1',
    rows: [row],
  };
  return {
    schema: 'atlas.candidate-feature-snapshot.v1',
    ...payload,
    rowCount: 1,
    snapshotChecksum: candidateFeatureSnapshotChecksum(payload),
    identityAuthority: false,
    canonicalOwnerChanged: false,
    producerRevision: 'producer:1',
  };
}

function manifest() {
  return buildXgboostFeatureProjectionV2({
    projectionRevision: 'projection:v2',
    sourceFeatureRevision: 'features:1',
    modelAbiRevision: 'model-abi:v2',
    mappings: CANDIDATE_SCALAR_FEATURES.map((sourceName) => ({
      targetName: sourceName,
      sourceName,
      derivationRevision: 'derivation:v1',
      evidenceRefs: [`evidence:${sourceName}`],
      nullPolicy: 'REJECT' as const,
    })),
  });
}

describe('XGBoost feature projection V2', () => {
  it('materializes the typed candidate ABI without legacy aliases', () => {
    const map = ordinalMap();
    const result = materializeXgboostFeatureProjectionV2({ manifest: manifest(), snapshot: snapshot({}, map), ordinalMap: map });
    expect(result.status).toBe('ADMITTED');
    if (result.status === 'ADMITTED') {
      expect(result.featureNames).toEqual([...CANDIDATE_SCALAR_FEATURES]);
      expect(result.rows[0]?.sourceRef).toBe('src/0.ts');
      expect(result.rows[0]?.values).toHaveLength(CANDIDATE_SCALAR_FEATURES.length);
    }
  });

  it('rejects null feature evidence instead of defaulting to zero', () => {
    const result = materializeXgboostFeatureProjectionV2({
      manifest: manifest(),
      snapshot: snapshot({ semanticRelevance: null }),
      ordinalMap: ordinalMap(),
    });
    expect(result).toEqual({ status: 'REJECTED', reason: 'FEATURE_VALUE_MISSING:0:semanticRelevance' });
  });

  it('rejects missing source identity before model input is produced', () => {
    const result = materializeXgboostFeatureProjectionV2({
      manifest: manifest(),
      snapshot: snapshot({ sourceRef: null }),
      ordinalMap: ordinalMap(),
    });
    expect(result).toEqual({
      status: 'REJECTED',
      reason: 'ORDINAL_MAP_BINDING_FAILED:FEATURE_ROW_IDENTITY_REVISION_MISMATCH:0:sourceRef',
    });
  });

  it('rejects changed values, counts, and ordinal or revision mismatches', () => {
    const original = snapshot();
    const map = ordinalMap();
    const changed = structuredClone(original);
    changed.rows[0]!.semanticRelevance = 0.9;
    expect(materializeXgboostFeatureProjectionV2({ manifest: manifest(), snapshot: changed, ordinalMap: map }))
      .toEqual({ status: 'REJECTED', reason: 'SNAPSHOT_CHECKSUM_MISMATCH' });
    expect(materializeXgboostFeatureProjectionV2({ manifest: manifest(), snapshot: { ...original, rowCount: 2 }, ordinalMap: map }))
      .toEqual({ status: 'REJECTED', reason: 'SNAPSHOT_ROW_COUNT_MISMATCH' });
    expect(materializeXgboostFeatureProjectionV2({ manifest: manifest(), snapshot: snapshot({ candidateOrdinal: 1 }), ordinalMap: map }))
      .toEqual({ status: 'REJECTED', reason: 'SNAPSHOT_ORDINAL_SEQUENCE_INVALID' });
    expect(materializeXgboostFeatureProjectionV2({ manifest: manifest(), snapshot: snapshot({ workspaceRevision: 'workspace:other' }), ordinalMap: map }))
      .toEqual({ status: 'REJECTED', reason: 'SNAPSHOT_ROW_REVISION_MISMATCH' });
  });

  it('rejects a different valid ordinal map even when the snapshot checksum is recomputed', () => {
    const otherMap = ordinalMap({ canonicalId: 'candidate:other', packetKey: 'packet:other' });
    const selfConsistentSnapshot = snapshot({}, otherMap);
    const result = materializeXgboostFeatureProjectionV2({
      manifest: manifest(),
      snapshot: selfConsistentSnapshot,
      ordinalMap: otherMap,
    });
    expect(result).toEqual({
      status: 'REJECTED',
      reason: 'ORDINAL_MAP_BINDING_FAILED:FEATURE_ROW_IDENTITY_REVISION_MISMATCH:0:canonicalId',
    });
  });

});
