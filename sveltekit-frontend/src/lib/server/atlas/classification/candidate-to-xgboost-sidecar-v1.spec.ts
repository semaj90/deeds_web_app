import { describe, expect, it } from 'vitest';
import { canonicalSha256V1 } from '../prefill/canonical-hash-v1.js';
import { candidateFeatureSnapshotV1Schema, candidateFeatureSnapshotChecksum } from '../features/candidate-feature-snapshot-v1.js';
import { XGBOOST_SIDECAR_FEATURES } from './xgboost-sidecar-feature-admission-v1.js';
import { buildXgboostSidecarFeatureProjectionV1 } from './xgboost-sidecar-feature-projection-v1.js';
import { projectCandidateToXgboostSidecarV1 } from './candidate-to-xgboost-sidecar-v1.js';

function fixture() {
  const row = { schema: 'atlas.candidate-feature-row.v1', candidateOrdinal: 0, canonicalId: 'c',
    packetKey: 'p', sourceRef: 'src/a', treeNodeId: null, symbolVersionId: null,
    workspaceRevision: 'ws', sourceRevision: 'src', graphRevision: null, semanticRevision: null,
    featureRevision: 'f', representationBindings: [], laneMask: [], degradedIdentity: false, evidenceRefs: [] };
  const body = { schema: 'atlas.candidate-feature-snapshot.v1', candidateSnapshotRevision: 's',
    ordinalMapChecksum: 'a'.repeat(64), workspaceRevision: 'ws', featureRevision: 'f',
    rowCount: 1, rows: [row], identityAuthority: false, canonicalOwnerChanged: false, producerRevision: 'p1' };
  const normalized = candidateFeatureSnapshotV1Schema.parse({ ...body, snapshotChecksum: 'a'.repeat(64) });
  const snapshot = { ...normalized, snapshotChecksum: candidateFeatureSnapshotChecksum({
    candidateSnapshotRevision: normalized.candidateSnapshotRevision, ordinalMapChecksum: normalized.ordinalMapChecksum,
    workspaceRevision: normalized.workspaceRevision, featureRevision: normalized.featureRevision, rows: normalized.rows,
  }) };
  const manifest = buildXgboostSidecarFeatureProjectionV1({ projectionRevision: 'p1', sourceFeatureRevision: 'f',
    mappings: XGBOOST_SIDECAR_FEATURES.map((targetName) => ({ targetName, sourceName: targetName,
      derivationRevision: 'fixture', evidenceRefs: ['fixture'] })) });
  const supplements = { candidateSnapshotRevision: 's', snapshotChecksum: snapshot.snapshotChecksum,
    workspaceRevision: 'ws', featureRevision: 'f', byCanonicalId: {
      c: Object.fromEntries(XGBOOST_SIDECAR_FEATURES.map((name, i) => [name, i + 0.25])),
    } };
  return { snapshot, manifest, supplements };
}

describe('SYN-01 named sidecar projection', () => {
  it('preserves all sixteen named positions', () => {
    const result = projectCandidateToXgboostSidecarV1(fixture());
    expect(result.status).toBe('ADMITTED');
    if (result.status === 'ADMITTED') expect(result.rows[0]?.values).toEqual(Array.from({ length: 16 }, (_, i) => i + 0.25));
  });
  it('rejects absent, nonfinite and stale supplements', () => {
    const f = fixture();
    expect(projectCandidateToXgboostSidecarV1({ ...f, supplements: undefined }).status).toBe('REJECTED');
    f.supplements.byCanonicalId.c.cosine_score = Infinity;
    expect(projectCandidateToXgboostSidecarV1(f).status).toBe('REJECTED');
    expect(projectCandidateToXgboostSidecarV1({ ...f, supplements: { ...f.supplements, workspaceRevision: 'old' } }).status).toBe('REJECTED');
  });
  it('rejects unsupported ABI revisions', () => {
    const f = fixture();
    expect(projectCandidateToXgboostSidecarV1({ ...f, manifest: { ...f.manifest, targetFeatureSchemaRevision: 'unknown' } }).status).toBe('REJECTED');
  });
});
