import { sql } from 'drizzle-orm';
import { boolean, check, integer, jsonb, pgTable, real, text, timestamp, uuid, index, unique } from 'drizzle-orm/pg-core';

// Declares manual SQL owned by:
//   drizzle/manual/20261212_feature_label_candidate_evidence_v1.sql
//   drizzle/manual/20261212b_feature_label_candidate_evidence_v1_constraints.sql
// Zod owner: scripts/atlas/lib/feature-label-evidence-row-v1.mjs (atlas.feature-label-evidence.v1).
// Known drift: the live signal_mask is GENERATED ... VIRTUAL; Drizzle 0.45 emits STORED.
// Never run drizzle-kit push against this table.

const FEATURE_COLUMNS = [
  'eg2_label_cosine',
  'eg2_centroid_cosine',
  'bm25_phrase',
  'ast_symbol_support',
  'import_support',
  'obo_concept_match',
  'entity_overlap',
  'domain_probability',
  'pagerank_authority',
  'ppr_proximity',
  'kmeans_term_support',
  'community_fit',
  'taxonomy_specificity',
  'path_role_support',
  'cross_signal_agreement',
  'reviewed_prior',
] as const;

const NULL_REASON_KEYS_SQL = sql.raw(
  `ARRAY[${FEATURE_COLUMNS.map((c) => `'${c}'`).join(',')}]`,
);

export const featureLabelCandidateEvidenceV1 = pgTable(
  'feature_label_candidate_evidence_v1',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    abi: text('abi').notNull().default('atlas.feature-label-evidence.v1'),
    packetKey: text('packet_key').notNull(),
    sourceRef: text('source_ref').notNull(),
    sourceRevision: text('source_revision').notNull(),
    featureRevision: text('feature_revision').notNull(),
    candidateLabel: text('candidate_label').notNull(),
    candidateMethod: text('candidate_method').notNull(),
    eg2LabelCosine: real('eg2_label_cosine'),
    eg2CentroidCosine: real('eg2_centroid_cosine'),
    bm25Phrase: real('bm25_phrase'),
    astSymbolSupport: real('ast_symbol_support'),
    importSupport: real('import_support'),
    oboConceptMatch: real('obo_concept_match'),
    entityOverlap: real('entity_overlap'),
    domainProbability: real('domain_probability'),
    pagerankAuthority: real('pagerank_authority'),
    pprProximity: real('ppr_proximity'),
    kmeansTermSupport: real('kmeans_term_support'),
    communityFit: real('community_fit'),
    taxonomySpecificity: real('taxonomy_specificity'),
    pathRoleSupport: real('path_role_support'),
    crossSignalAgreement: real('cross_signal_agreement'),
    reviewedPrior: real('reviewed_prior'),
    // Bit i set when feature i is measured (order matches FEATURE_COLUMNS). Owned by the DB.
    signalMask: integer('signal_mask').generatedAlwaysAs(
      sql`((eg2_label_cosine IS NOT NULL)::int | ((eg2_centroid_cosine IS NOT NULL)::int << 1) | ((bm25_phrase IS NOT NULL)::int << 2) | ((ast_symbol_support IS NOT NULL)::int << 3) | ((import_support IS NOT NULL)::int << 4) | ((obo_concept_match IS NOT NULL)::int << 5) | ((entity_overlap IS NOT NULL)::int << 6) | ((domain_probability IS NOT NULL)::int << 7) | ((pagerank_authority IS NOT NULL)::int << 8) | ((ppr_proximity IS NOT NULL)::int << 9) | ((kmeans_term_support IS NOT NULL)::int << 10) | ((community_fit IS NOT NULL)::int << 11) | ((taxonomy_specificity IS NOT NULL)::int << 12) | ((path_role_support IS NOT NULL)::int << 13) | ((cross_signal_agreement IS NOT NULL)::int << 14) | ((reviewed_prior IS NOT NULL)::int << 15))`,
    ),
    nullReasons: jsonb('null_reasons').$type<Record<string, string>>().notNull().default({}),
    canonical: boolean('canonical').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => {
    const nullMatch = FEATURE_COLUMNS.map((c) => {
      const col = table[camel(c)];
      return sql`((${col} IS NULL) = (${table.nullReasons} ? ${c}))`;
    });
    return [
      // Check names follow the live Postgres auto-names (`<table>_<column>_check`), per the drift pull.
      check('feature_label_candidate_evidence_v1_abi_check', sql`${table.abi} = 'atlas.feature-label-evidence.v1'`),
      check('feature_label_candidate_evidence_v1_packet_key_check', sql`btrim(${table.packetKey}) <> ''`),
      check('feature_label_candidate_evidence_v1_source_ref_check', sql`btrim(${table.sourceRef}) <> ''`),
      check('feature_label_candidate_evidence_v1_source_revision_check', sql`${table.sourceRevision} ~ '^sha256:[0-9a-f]{64}$'`),
      check('feature_label_candidate_evidence_v1_feature_revision_check', sql`btrim(${table.featureRevision}) <> ''`),
      check('feature_label_candidate_evidence_v1_candidate_label_check', sql`btrim(${table.candidateLabel}) <> '' AND length(${table.candidateLabel}) <= 256`),
      check(
        'feature_label_candidate_evidence_v1_candidate_method_check',
        sql`${table.candidateMethod} IN ('BM25_PHRASE','EG2_LABEL','CENTROID_TERM','AST_SYMBOL','IMPORT','OBO_CONCEPT','ENTITY','DOMAIN','GRAPH_NEIGHBOR','LABEL_PROPAGATION')`,
      ),
      ...FEATURE_COLUMNS.map((c) =>
        check(`feature_label_candidate_evidence_v1_${c}_check`, sql`${table[camel(c)]} BETWEEN 0 AND 1`),
      ),
      check('feature_label_candidate_evidence_v1_null_reason_match', sql.join(nullMatch, sql` AND `)),
      check(
        'feature_label_candidate_evidence_v1_null_reason_keys',
        sql`(${table.nullReasons} - ${NULL_REASON_KEYS_SQL}) = '{}'::jsonb`,
      ),
      check('feature_label_candidate_evidence_v1_null_reasons_check', sql`jsonb_typeof(${table.nullReasons}) = 'object'`),
      check('feature_label_candidate_evidence_v1_canonical_check', sql`${table.canonical} = false`),
      unique('feature_label_candidate_evidence_v1_identity_key').on(
        table.packetKey,
        table.sourceRef,
        table.sourceRevision,
        table.candidateMethod,
        table.candidateLabel,
        table.featureRevision,
      ),
      index('feature_label_candidate_evidence_v1_packet_idx').on(table.packetKey, table.sourceRef, table.featureRevision),
      index('feature_label_candidate_evidence_v1_rev_idx').on(table.sourceRevision),
    ];
  },
);

function camel(snake: string): string {
  return snake.replace(/_([a-z0-9])/g, (_, ch: string) => ch.toUpperCase());
}
