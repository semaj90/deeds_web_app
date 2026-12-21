import { z } from 'zod';
import { createHash } from 'node:crypto';
export { CONTEXTUAL_FEATURE_DEFINITIONS_25_V1, ATLAS_RANK_FEATURE_DEFINITIONS_V1 } from '$lib/atlas-feature-definitions-v1.js';

/**
 * 25-column contextual MLP diagnostic feature layout.
 * Must match `scripts/atlas/audit-embedding-contextual-mlp-aten-v1.mjs`
 * and `python/atlas_graph_runtime/contextual_25_to_rank_13_v1.py`.
 *
 * NOTE: column 2 is `exact_symbol_match` (not `explicit_symbol_match`).
 * Do NOT silently substitute this layout for `ATLAS_RANK_FEATURE_NAMES_V1`.
 */
export const CANDIDATE_FEATURE_NAMES_25 = [
  'semantic_similarity_768',
  'lexical_score',
  'exact_symbol_match',
  'ast_signal',
  'authority_norm',
  'community_fit',
  'domain_fit_query',
  'concept_fit',
  'nary_relation_fit',
  'kmeans_centroid_similarity',
  'kmeans_cluster_rank',
  'som_distance',
  'som_neighbor_radius',
  'hilbert_locality',
  'summary_quality',
  'summary_provenance',
  'recency',
  'retrieval_frequency',
  'execution_utility',
  'graph_distance',
  'process_fit',
  'dependency_fanout',
  'feature_label_confidence',
  'source_revision_match',
  'representation_revision_match',
] as const;

export type CandidateFeatureName25 = (typeof CANDIDATE_FEATURE_NAMES_25)[number];

export const ATLAS_RANK_FEATURE_NAMES_V1 = [
  'eg2_768_cos',
  'eg2_512_cos',
  'eg2_256_cos',
  'eg2_128_cos',
  'bm25_csr_norm',
  'byte_ngram_csr_norm',
  'obo_overlap',
  'tree_graphsage_cos',
  'ppr_score',
  'explicit_symbol_hit',
  'user_term_weight_norm',
  'ast_depth_norm',
  'byte_span_log_norm',
] as const;

export const ATLAS_RANK_FEATURE_SCHEMA_REVISION_V1 = 'atlas-rank-features-v1';

export function atlasRankFeatureSchemaSha256V1(): string {
  // Match the canonical Python JSON key order and compact UTF-8 serialization.
  return createHash('sha256').update(JSON.stringify({
    featureNames: ATLAS_RANK_FEATURE_NAMES_V1,
    revision: ATLAS_RANK_FEATURE_SCHEMA_REVISION_V1,
    schema: 'atlas.rank-feature-schema.v1',
  })).digest('hex');
}

export type AtlasRankFeatureNameV1 = (typeof ATLAS_RANK_FEATURE_NAMES_V1)[number];

export type ContextualCorrespondenceV1 =
  | 'DIRECT_REQUIRES_QUALIFICATION'
  | 'PROXY_ONLY'
  | 'MISSING_FROM_CONTEXTUAL';

export interface ContextualToRankMappingEntryV1 {
  readonly rank: AtlasRankFeatureNameV1;
  readonly direct?: CandidateFeatureName25;
  readonly proxies?: readonly CandidateFeatureName25[];
}

export const CONTEXTUAL_25_TO_RANK_13_V1: readonly ContextualToRankMappingEntryV1[] = Object.freeze([
  { rank: 'eg2_768_cos', direct: 'semantic_similarity_768' },
  { rank: 'eg2_512_cos' },
  { rank: 'eg2_256_cos' },
  { rank: 'eg2_128_cos' },
  { rank: 'bm25_csr_norm', direct: 'lexical_score' },
  { rank: 'byte_ngram_csr_norm' },
  { rank: 'obo_overlap', proxies: ['concept_fit'] },
  { rank: 'tree_graphsage_cos' },
  { rank: 'ppr_score', proxies: ['authority_norm', 'graph_distance'] },
  { rank: 'explicit_symbol_hit', direct: 'exact_symbol_match' },
  { rank: 'user_term_weight_norm' },
  { rank: 'ast_depth_norm', proxies: ['ast_signal'] },
  { rank: 'byte_span_log_norm' },
]);

const nonblankIdentity = z.string().refine((value) => value.trim().length > 0);

export const ContextualRankIdentityV1Schema = z.object({
  canonicalId: nonblankIdentity,
  sourceRevision: nonblankIdentity,
  workspaceRevision: nonblankIdentity,
  queryDigest: nonblankIdentity,
}).strict();

export type ContextualRankIdentityV1 = z.infer<typeof ContextualRankIdentityV1Schema>;

export interface ContextualRankObservationV1 extends ContextualRankIdentityV1 {
  qualification: string;
  producerRevision: string;
  evidenceRef: string;
  value: number;
}

export interface Contextual25ToRank13DispositionV1 {
  feature: AtlasRankFeatureNameV1;
  status: 'QUALIFIED' | 'UNAVAILABLE';
  correspondence: ContextualCorrespondenceV1;
}

export interface Contextual25ToRank13ProjectionV1 {
  featureNames: AtlasRankFeatureNameV1[];
  featureSchemaRevision: typeof ATLAS_RANK_FEATURE_SCHEMA_REVISION_V1;
  featureSchemaSha256: string;
  values: (number | null)[];
  availability: boolean[];
  dispositions: Contextual25ToRank13DispositionV1[];
  canonicalAuthority: false;
  writesPerformed: false;
}

const CONTEXTUAL_INDEX = new Map<string, number>(
  CANDIDATE_FEATURE_NAMES_25.map((name, idx) => [name, idx]),
);

/**
 * Project only independently qualified, identity-bound observations into the
 * canonical 13D FourHead ranking ABI. Never aliases proxy-only columns or
 * fills missing columns from the 25-column contextual matrix.
 */
export function projectContextual25ToRank13V1(input: {
  contextual: readonly number[];
  observations?: Partial<Record<AtlasRankFeatureNameV1, Partial<ContextualRankObservationV1>>>;
  identity: ContextualRankIdentityV1;
}): Contextual25ToRank13ProjectionV1 {
  const parsedIdentity = ContextualRankIdentityV1Schema.safeParse(input.identity);
  if (
    !Array.isArray(input.contextual)
    || input.contextual.length !== CANDIDATE_FEATURE_NAMES_25.length
    || !parsedIdentity.success
  ) {
    throw new Error('CONTEXTUAL_RANK_IDENTITY_INVALID');
  }
  const identity = parsedIdentity.data;
  const observations = input.observations ?? {};

  const values: (number | null)[] = [];
  const availability: boolean[] = [];
  const dispositions: Contextual25ToRank13DispositionV1[] = [];

  for (const mapping of CONTEXTUAL_25_TO_RANK_13_V1) {
    const obs = observations[mapping.rank];
    const bound = Boolean(
      obs
      && obs.qualification === 'QUALIFIED'
      && typeof obs.producerRevision === 'string' && obs.producerRevision.trim().length > 0
      && typeof obs.evidenceRef === 'string' && obs.evidenceRef.trim().length > 0
      && obs.canonicalId === identity.canonicalId
      && obs.sourceRevision === identity.sourceRevision
      && obs.workspaceRevision === identity.workspaceRevision
      && obs.queryDigest === identity.queryDigest,
    );

    if (bound) {
      const value = obs?.value;
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        throw new Error('CONTEXTUAL_RANK_VALUE_INVALID');
      }
      if (mapping.rank === 'explicit_symbol_hit' && value !== 0 && value !== 1) {
        throw new Error('CONTEXTUAL_RANK_VALUE_INVALID');
      }
      if (mapping.direct) {
        const idx = CONTEXTUAL_INDEX.get(mapping.direct);
        const contextualValue = idx === undefined ? undefined : input.contextual[idx];
        if (
          typeof contextualValue !== 'number'
          || !Number.isFinite(contextualValue)
          || Math.abs(contextualValue - value) > 1e-6
        ) {
          throw new Error('CONTEXTUAL_RANK_DIRECT_VALUE_MISMATCH');
        }
      }
      values.push(value);
      availability.push(true);
      dispositions.push({
        feature: mapping.rank,
        status: 'QUALIFIED',
        correspondence: mapping.direct
          ? 'DIRECT_REQUIRES_QUALIFICATION'
          : mapping.proxies
            ? 'PROXY_ONLY'
            : 'MISSING_FROM_CONTEXTUAL',
      });
    } else {
      values.push(null);
      availability.push(false);
      dispositions.push({
        feature: mapping.rank,
        status: 'UNAVAILABLE',
        correspondence: mapping.direct
          ? 'DIRECT_REQUIRES_QUALIFICATION'
          : mapping.proxies
            ? 'PROXY_ONLY'
            : 'MISSING_FROM_CONTEXTUAL',
      });
    }
  }

  return {
    featureNames: CONTEXTUAL_25_TO_RANK_13_V1.map((m) => m.rank),
    featureSchemaRevision: ATLAS_RANK_FEATURE_SCHEMA_REVISION_V1,
    featureSchemaSha256: atlasRankFeatureSchemaSha256V1(),
    values,
    availability,
    dispositions,
    canonicalAuthority: false,
    writesPerformed: false,
  };
}
