import { buildSearchRuntimeFeatureBundleV1 } from './search-runtime-feature-bundle-provider-v1.js';
import { compileSearchRuntimeLiveFeatureJoinV1 } from './search-runtime-live-feature-join-v1.js';
import type { RevisionAuthorityEnvelopeV1 } from '../identity/revision-authority-envelope-v1.js';
import type { SearchRuntimeConfig } from '../../retrieval/search-runtime.js';

/** Compose existing read-only owners after the server has independently read their evidence.
 * An unavailable or incomplete join cannot become a scoring bundle. */
export function buildQualifiedSearchRuntimeFeatureBundleV1(input: {
  join: Parameters<typeof compileSearchRuntimeLiveFeatureJoinV1>[0];
  revisionAuthority: RevisionAuthorityEnvelopeV1;
}) {
  const joined = compileSearchRuntimeLiveFeatureJoinV1(input.join);
  if (joined.status !== 'ADMITTED' || !joined.snapshot || !joined.ordinalMap ||
      !joined.candidateCount || joined.acceptedCount !== joined.candidateCount) return null;
  return buildSearchRuntimeFeatureBundleV1({ requestId: input.join.requestId,
    ordinalMap: joined.ordinalMap, snapshot: joined.snapshot, revisionAuthority: input.revisionAuthority });
}

/** Adapt independently read server evidence to SearchRuntime's existing score source.
 * The resolver must read profiles, supplements and revision authority for this actor and request.
 * The runtime's actual candidate envelopes remain the join input. */
export function createQualifiedSearchRuntimeScoreSourceV1(input: {
  manifest: unknown;
  readEvidence: (scope: Parameters<NonNullable<SearchRuntimeConfig['xgboostFeatureSource']>['resolve']>[0]) => Promise<{
    join: Omit<Parameters<typeof compileSearchRuntimeLiveFeatureJoinV1>[0], 'requestId' | 'workspaceRevision' | 'response'>;
    revisionAuthority: RevisionAuthorityEnvelopeV1;
  } | null>;
}): NonNullable<SearchRuntimeConfig['xgboostFeatureSource']> {
  return {
    manifest: input.manifest,
    async resolve(scope) {
      if (!scope.readOnly) return null;
      const evidence = await input.readEvidence(scope);
      if (!evidence) return null;
      if (evidence.revisionAuthority.workspaceRevision !== scope.workspaceRevision ||
          !evidence.join.profiles.length ||
          evidence.join.profiles.some(profile => profile.repositoryId !== evidence.revisionAuthority.repositoryId)) {
        throw new Error('SCORE_SOURCE_AUTHORITY_SCOPE_MISMATCH');
      }
      return buildQualifiedSearchRuntimeFeatureBundleV1({ revisionAuthority: evidence.revisionAuthority,
        join: { ...evidence.join, requestId: scope.requestId, workspaceRevision: scope.workspaceRevision,
          response: { packets: [...scope.candidates], provenance: { readOnly: scope.readOnly } } } });
    },
  };
}
