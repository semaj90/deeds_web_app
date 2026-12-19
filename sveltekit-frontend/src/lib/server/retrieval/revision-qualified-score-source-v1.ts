import { createQualifiedSearchRuntimeScoreSourceV1 } from '../atlas/retrieval/search-runtime-qualified-feature-bundle-v1.js';
import { resolveRevisionQualifiedShadowSourcesV1, type CanonicalShadowProvidersV1 } from './revision-qualified-shadow-provider-v1.js';
import type { RevisionAuthorityEnvelopeV1 } from '../atlas/identity/revision-authority-envelope-v1.js';
import type { SearchRuntimeConfig } from './search-runtime.js';
import type { GraphFeatureSnapshotAdmissionV1 } from '../atlas/graph/graph-feature-snapshot-contract-v1.js';
import type { CandidateOrdinalMapV1 } from '../atlas/features/canonical-candidate-v1.js';

type ScoreScope = Parameters<NonNullable<SearchRuntimeConfig['xgboostFeatureSource']>['resolve']>[0];

/** Compose the existing source-byte and chunk-lineage verifier with scoring.
 * The server must supply actor-scoped owners and a reviewed projection manifest.
 * No source is enabled until those owners can independently resolve the request. */
export function createRevisionQualifiedScoreSourceV1(input: {
  manifest: unknown;
  policyRevision: string;
  representationRevision: string;
  producerRevision: string;
  taskKind: string;
  resolveOwners: (scope: ScoreScope) => Promise<{
    owners: CanonicalShadowProvidersV1;
    revisionAuthority: RevisionAuthorityEnvelopeV1;
    // Optional server-owned reader. It must independently resolve the sealed graph
    // projection for this exact actor-scoped ordinal map.
    loadGraphAdmission?: (map: CandidateOrdinalMapV1) => Promise<GraphFeatureSnapshotAdmissionV1 | null>;
  } | null>;
}): NonNullable<SearchRuntimeConfig['xgboostFeatureSource']> {
  return { manifest: input.manifest, async resolve(scope) {
    if (!scope.readOnly) return null;
    let expectedMapChecksum: string | null = null;
    const scoped = createQualifiedSearchRuntimeScoreSourceV1({
      manifest: input.manifest,
      async readEvidence(scope) {
        const resolved = await input.resolveOwners(scope);
        if (!resolved || resolved.revisionAuthority.workspaceRevision !== scope.workspaceRevision) return null;
        const snapshot = await resolved.owners.loadSnapshot({ requestId: scope.requestId, workspaceRevision: scope.workspaceRevision });
        if (!snapshot || snapshot.ordinalMap.rowCount !== scope.candidates.length) return null;
        expectedMapChecksum = snapshot.ordinalMap.ordinalMapChecksum;
        const verified = await resolveRevisionQualifiedShadowSourcesV1({ requestId: scope.requestId,
          workspaceRevision: scope.workspaceRevision, packets: scope.candidates },
          { ...resolved.owners, loadSnapshot: async () => snapshot });
        if (verified.status !== 'SOURCE_VERIFIED_NOT_ADMITTED' ||
            verified.rows.profiles.some(profile => profile.semantic?.representationRevision !== input.representationRevision)) return null;
        const graphAdmission = resolved.loadGraphAdmission
          ? await resolved.loadGraphAdmission(snapshot.ordinalMap) : null;
        return { revisionAuthority: resolved.revisionAuthority, join: {
          policyRevision: input.policyRevision, representationRevision: input.representationRevision,
          producerRevision: input.producerRevision, taskKind: input.taskKind,
          candidateSnapshotRevision: snapshot.ordinalMap.candidateSnapshotRevision,
          ordinalMap: snapshot.ordinalMap,
          ...(graphAdmission ? { graphAdmission } : {}),
          profiles: verified.rows.profiles, supplements: verified.rows.supplements,
        } };
      },
    });
    const bundle = await scoped.resolve(scope);
    return bundle && bundle.ordinalMapChecksum === expectedMapChecksum ? bundle : null;
  } };
}
