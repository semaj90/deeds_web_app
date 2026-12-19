import { candidateFeatureSnapshotIntegrityErrorV1, candidateFeatureSnapshotV1Schema } from '../features/candidate-feature-snapshot-v1.js';
import { CANDIDATE_SCALAR_FEATURES } from '../features/candidate-feature-columnar-v1.js';
import { materializeXgboostSidecarFeatureProjectionV1, xgboostSidecarFeatureProjectionV1Schema } from './xgboost-sidecar-feature-projection-v1.js';
import { XGBOOST_SIDECAR_FEATURES } from './xgboost-sidecar-feature-admission-v1.js';

/** SYN-01 uses the registered named projection. Additional measurements must be
 * supplied by the qualified producer for this snapshot and candidate. */
export function projectCandidateToXgboostSidecarV1(input: {
  snapshot: unknown;
  manifest: unknown;
  supplements?: { candidateSnapshotRevision: string; snapshotChecksum: string; workspaceRevision: string;
    featureRevision: string; byCanonicalId: Readonly<Record<string, Readonly<Record<string, number | null>>>> };
}) {
  const parsed = candidateFeatureSnapshotV1Schema.safeParse(input.snapshot);
  const projection = xgboostSidecarFeatureProjectionV1Schema.safeParse(input.manifest);
  const reject = (reason: string) => ({ status: 'REJECTED' as const, reason });
  if (!parsed.success || !projection.success) return reject('SNAPSHOT_OR_PROJECTION_INVALID');
  const snapshot = parsed.data;
  const error = candidateFeatureSnapshotIntegrityErrorV1(snapshot);
  if (error) return reject(error);
  if (projection.data.sourceFeatureRevision !== snapshot.featureRevision) return reject('SOURCE_FEATURE_REVISION_MISMATCH');
  const supplement = input.supplements;
  if (supplement && (supplement.candidateSnapshotRevision !== snapshot.candidateSnapshotRevision ||
      supplement.snapshotChecksum !== snapshot.snapshotChecksum || supplement.workspaceRevision !== snapshot.workspaceRevision ||
      supplement.featureRevision !== snapshot.featureRevision)) return reject('SUPPLEMENT_SNAPSHOT_MISMATCH');
  const scalarNames = new Set<string>(CANDIDATE_SCALAR_FEATURES);
  const seen = new Set<string>();
  const rows = [];
  for (const row of [...snapshot.rows].sort((a, b) => a.candidateOrdinal - b.candidateOrdinal)) {
    if (row.degradedIdentity || !row.packetKey || !row.sourceRef || seen.has(row.canonicalId)) return reject('CANDIDATE_IDENTITY_INVALID');
    seen.add(row.canonicalId);
    const values: Record<string, number | null | undefined> = { ...supplement?.byCanonicalId[row.canonicalId] };
    for (const name of CANDIDATE_SCALAR_FEATURES) {
      if (Object.hasOwn(values, name)) return reject('SUPPLEMENT_SHADOWS_SNAPSHOT');
      values[name] = row[name];
    }
    // A supplement may provide separately named measurements, never override snapshot columns.
    if (projection.data.mappings.some((m) => !scalarNames.has(m.sourceName) && !supplement))
      return reject('SUPPLEMENT_REQUIRED');
    const result = materializeXgboostSidecarFeatureProjectionV1({ manifest: projection.data, sourceValues: values });
    if (result.status !== 'ADMITTED') return reject(result.reason);
    rows.push({ canonicalId: row.canonicalId, packetKey: row.packetKey, candidateOrdinal: row.candidateOrdinal,
      values: XGBOOST_SIDECAR_FEATURES.map((name) => result.values[name]!) });
  }
  return { status: 'ADMITTED' as const, featureNames: [...XGBOOST_SIDECAR_FEATURES], rows,
    snapshotChecksum: snapshot.snapshotChecksum, projectionRevision: projection.data.projectionRevision };
}
