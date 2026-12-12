import { createHash } from 'node:crypto';

import { materializeCandidateOrdinalMap } from '../features/canonical-candidate-v1.js';
import type { SearchRuntimeAceResolverSourcesV1 } from './search-runtime-ace-resolver-v1.js';

/**
 * FIXTURE_ONLY resolveSources provider for createSearchRuntimeAceResolverV1.
 *
 * It exists to prove the resolver contract (identity, ordinal map, feature rows,
 * lane masks, producer revisions, rejections). It performs no I/O, claims no
 * admitted workspace identity, and must never be wired as a production provider.
 * A production provider needs a revision-qualified source/chunk cohort
 * (see materialize-current-chunk-ordinal-map-v2.mts) for a named workspaceRevision.
 */
export const SEARCH_RUNTIME_ACE_FIXTURE_ONLY_V1 = 'FIXTURE_ONLY' as const;

export interface FixtureCandidateV1 {
  canonicalId: string;
  packetKey: string;
  sourceRef: string;
  /** sha256:<64 hex> of the fixture source bytes. */
  sourceRevision: string;
}

export interface FixtureSourcesInputV1 {
  workspaceRevision: string;
  requestId: string;
  candidates: readonly FixtureCandidateV1[];
  /** Measured semantic cosine by canonicalId. A missing entry stays null (never zero-filled). */
  cosineByCanonicalId?: Readonly<Record<string, number>>;
  representationRevision?: string | null;
  graphRevision?: string | null;
}

function featureRow(
  candidate: FixtureCandidateV1,
  ordinal: number,
  input: FixtureSourcesInputV1,
) {
  const cosine = input.cosineByCanonicalId?.[candidate.canonicalId];
  const row = {
    schema: 'atlas.retrieval-router-feature-row.v1' as const,
    candidateOrdinal: ordinal,
    canonicalId: candidate.canonicalId,
    packetKey: candidate.packetKey,
    sourceRef: candidate.sourceRef,
    sourceRevision: candidate.sourceRevision,
    treeNodeId: null,
    sourceVersionReceiptId: null,
    reconciliationReceiptId: null,
    workspaceRevision: input.workspaceRevision,
    featureRevision: 'fixture-feature:r1',
    graphRevision: input.graphRevision ?? null,
    semantic: {
      representationId: 'semantic_768' as const,
      representationRevision: input.representationRevision ?? 'semantic_768:fixture',
      dimension: 768 as const,
      cosine: cosine ?? null,
    },
    latent: null,
    structure: { hasFunction: false, hasCall: false, hasDatabaseAccess: false, hasNetworkCall: false, hasTest: false, hasErrorHandler: false, astPatternMask: Array(32).fill(0) },
    ontology: { mask: Array(32).fill(0), classes: [] },
    lexical: { nounDensity: null, verbDensity: null, identifierOverlap: null, bm25Score: null, bm42ChallengerScore: null },
    graph: { pageRank: null, personalizedPageRank: null, degree: null, communityId: null, hopDistance: null },
    cluster: { kmeansClusterId: null, kmeansProbability: null, somRow: null, somCol: null, somDistance: null },
    temporal: { recency: null, changeFrequency: null, mutationStatus: 'UNKNOWN' as const },
    evidence: { groundingExact: false, validatorPassed: false, authorityWeight: null, evidenceRefs: [] },
    flattenedTags: [],
  };
  const rowDigest = createHash('sha256').update(JSON.stringify(row)).digest('hex');
  return { ...row, rowDigest };
}

export function buildFixtureOnlySourcesV1(input: FixtureSourcesInputV1): SearchRuntimeAceResolverSourcesV1 {
  const ordinalMap = materializeCandidateOrdinalMap({
    candidates: input.candidates.map((candidate) => ({
      canonicalId: candidate.canonicalId,
      packetKey: candidate.packetKey,
      sourceRef: candidate.sourceRef,
      treeNodeId: null,
      symbolVersionId: null,
      graphRevision: input.graphRevision ?? null,
      semanticRevision: null,
      workspaceRevision: input.workspaceRevision,
      sourceRevision: candidate.sourceRevision,
    })),
    candidateSnapshotRevision: 'fixture-snapshot:r1',
    workspaceRevision: input.workspaceRevision,
    producerRevision: 'fixture-ordinal:r1',
  });
  return {
    candidates: input.candidates.map((candidate) => ({
      ...candidate,
      workspaceRevision: input.workspaceRevision,
    })),
    ordinalMap,
    rows: input.candidates.map((candidate, index) => featureRow(candidate, index, input)),
    // Lane availability follows what was measured: semantic lane only when a cosine exists.
    laneMaskByOrdinal: Object.fromEntries(
      input.candidates.map((candidate, index) => [
        String(index),
        input.cosineByCanonicalId?.[candidate.canonicalId] === undefined ? [] : ['semantic' as const],
      ]),
    ),
    producerRevision: `fixture-only:${SEARCH_RUNTIME_ACE_FIXTURE_ONLY_V1}:r1`,
    requestId: input.requestId,
    tokenBudget: 1200,
    retrievalPolicyRevision: 'fixture-policy:r1',
    acePlaybookRevision: 'fixture-playbook:r1',
    representationRevision: input.representationRevision === undefined ? 'semantic_768:fixture' : input.representationRevision,
    graphRevision: input.graphRevision ?? null,
  };
}
