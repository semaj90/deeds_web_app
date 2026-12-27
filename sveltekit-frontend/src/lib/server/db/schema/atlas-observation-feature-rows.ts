import { sql } from 'drizzle-orm';
import {
  pgTable,
  text,
  integer,
  bigint,
  real,
  jsonb,
  timestamp,
  index,
  primaryKey,
  check,
} from 'drizzle-orm/pg-core';

/**
 * ORF-2 exact metadata/filter materialization.
 *
 * No pgvector ANN index lives here by default. Semantic ANN remains a Qdrant
 * executor and bounded exact semantic remains cuVS/optional pgvector exact.
 */
export const atlasObservationFeatureRows = pgTable(
  'atlas_observation_feature_rows',
  {
    packetKey: text('packet_key').notNull(),
    featureRevision: text('feature_revision').notNull(),
    rowOrdinal: bigint('row_ordinal', { mode: 'number' }),
    rowIdentityChecksum: text('row_identity_checksum'),
    sourceRef: text('source_ref').notNull(),
    sourceRevision: text('source_revision'),
    registryRevision: text('registry_revision'),
    sourceVersionReceiptId: text('source_version_receipt_id'),
    workspaceRevision: text('workspace_revision'),
    representationId: text('representation_id'),
    representationRevision: text('representation_revision'),
    treeNodeId: text('tree_node_id'),

    ontologyClasses: text('ontology_classes').array().notNull().default(sql`'{}'::text[]`),
    astObservationKinds: text('ast_observation_kinds').array().notNull().default(sql`'{}'::text[]`),
    langextractClasses: text('langextract_classes').array().notNull().default(sql`'{}'::text[]`),
    flattenedTags: text('flattened_tags').array().notNull().default(sql`'{}'::text[]`),

    ontologyMask: jsonb('ontology_mask').notNull(),
    astPatternMask: jsonb('ast_pattern_mask').notNull(),
    structuralFlags: jsonb('structural_flags').notNull(),
    evidenceRefs: text('evidence_refs').array().notNull().default(sql`'{}'::text[]`),
    clusterFeatureProjection: jsonb('cluster_feature_projection'),

    kmeansClusterId: integer('kmeans_cluster_id'),
    somRow: integer('som_row'),
    somCol: integer('som_col'),
    communityId: text('community_id'),
    pagerank: real('pagerank'),
    personalizedPagerank: real('personalized_pagerank'),

    producerRevision: text('producer_revision').notNull(),
    inputDigest: text('input_digest').notNull(),
    querySha256: text('query_sha256'),
    queryVectorSha256: text('query_vector_sha256'),
    featureAbiRevision: text('feature_abi_revision'),
    featureMaskU16: integer('feature_mask_u16'),
    ordinalEpoch: text('ordinal_epoch'),
    ordinalMapSha256: text('ordinal_map_sha256'),
    featureValues: jsonb('feature_values'),
    featureProvenance: jsonb('feature_provenance'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    queryFeaturesCheck: check('atlas_observation_query_features_v1_check', sql`
      (${table.querySha256} IS NULL AND ${table.queryVectorSha256} IS NULL AND ${table.featureAbiRevision} IS NULL
       AND ${table.featureMaskU16} IS NULL AND ${table.ordinalEpoch} IS NULL AND ${table.ordinalMapSha256} IS NULL
       AND ${table.featureValues} IS NULL AND ${table.featureProvenance} IS NULL)
      OR (${table.querySha256} IS NOT NULL AND ${table.querySha256} ~ '^sha256:[a-f0-9]{64}$'
       AND (${table.queryVectorSha256} IS NULL OR ${table.queryVectorSha256} ~ '^sha256:[a-f0-9]{64}$')
       AND ${table.featureAbiRevision} IS NOT NULL AND ${table.featureAbiRevision} = 'atlas-rank-features-v1'
       AND ${table.featureMaskU16} IS NOT NULL
       AND ((${table.featureMaskU16} & 15) = 0 OR ${table.queryVectorSha256} IS NOT NULL)
       AND ${table.featureMaskU16} BETWEEN 0 AND 8191 AND ${table.ordinalEpoch} IS NOT NULL
       AND ${table.ordinalMapSha256} IS NOT NULL AND ${table.ordinalMapSha256} ~ '^sha256:[a-f0-9]{64}$'
       AND ${table.sourceRevision} IS NOT NULL AND ${table.workspaceRevision} IS NOT NULL
       AND ${table.representationRevision} IS NOT NULL AND ${table.featureValues} IS NOT NULL
       AND jsonb_typeof(${table.featureValues}) = 'array' AND jsonb_array_length(${table.featureValues}) = 13
       AND jsonb_typeof(${table.featureValues} -> 0) = CASE WHEN (${table.featureMaskU16} & 1) <> 0 THEN 'number' ELSE 'null' END
       AND jsonb_typeof(${table.featureValues} -> 1) = CASE WHEN (${table.featureMaskU16} & 2) <> 0 THEN 'number' ELSE 'null' END
       AND jsonb_typeof(${table.featureValues} -> 2) = CASE WHEN (${table.featureMaskU16} & 4) <> 0 THEN 'number' ELSE 'null' END
       AND jsonb_typeof(${table.featureValues} -> 3) = CASE WHEN (${table.featureMaskU16} & 8) <> 0 THEN 'number' ELSE 'null' END
       AND jsonb_typeof(${table.featureValues} -> 4) = CASE WHEN (${table.featureMaskU16} & 16) <> 0 THEN 'number' ELSE 'null' END
       AND jsonb_typeof(${table.featureValues} -> 5) = CASE WHEN (${table.featureMaskU16} & 32) <> 0 THEN 'number' ELSE 'null' END
       AND jsonb_typeof(${table.featureValues} -> 6) = CASE WHEN (${table.featureMaskU16} & 64) <> 0 THEN 'number' ELSE 'null' END
       AND jsonb_typeof(${table.featureValues} -> 7) = CASE WHEN (${table.featureMaskU16} & 128) <> 0 THEN 'number' ELSE 'null' END
       AND jsonb_typeof(${table.featureValues} -> 8) = CASE WHEN (${table.featureMaskU16} & 256) <> 0 THEN 'number' ELSE 'null' END
       AND jsonb_typeof(${table.featureValues} -> 9) = CASE WHEN (${table.featureMaskU16} & 512) <> 0 THEN 'number' ELSE 'null' END
       AND jsonb_typeof(${table.featureValues} -> 10) = CASE WHEN (${table.featureMaskU16} & 1024) <> 0 THEN 'number' ELSE 'null' END
       AND jsonb_typeof(${table.featureValues} -> 11) = CASE WHEN (${table.featureMaskU16} & 2048) <> 0 THEN 'number' ELSE 'null' END
       AND jsonb_typeof(${table.featureValues} -> 12) = CASE WHEN (${table.featureMaskU16} & 4096) <> 0 THEN 'number' ELSE 'null' END
       AND ${table.featureProvenance} IS NOT NULL AND jsonb_typeof(${table.featureProvenance}) = 'object')`),
    pk: primaryKey({
      name: 'atlas_observation_feature_rows_pk',
      columns: [table.packetKey, table.featureRevision],
    }),
    rowOrdinalCheck: check('atlas_observation_feature_rows_row_ordinal_uint32', sql`${table.rowOrdinal} IS NULL OR (${table.rowOrdinal} >= 0 AND ${table.rowOrdinal} <= 4294967295)`),
    rowIdentityChecksumCheck: check('atlas_observation_feature_rows_row_identity_checksum_len', sql`${table.rowIdentityChecksum} IS NULL OR ${table.rowIdentityChecksum} ~ '^[a-f0-9]{64}$'`),
    sourceRefIdx: index('atlas_observation_feature_rows_source_ref_idx').on(table.sourceRef),
    workspaceFeatureIdx: index('atlas_observation_feature_rows_workspace_feature_idx').on(
      table.workspaceRevision,
      table.featureRevision,
    ),
    representationIdx: index('atlas_observation_feature_rows_representation_idx').on(
      table.representationId,
      table.representationRevision,
    ),
    treeNodeIdx: index('atlas_observation_feature_rows_tree_node_idx').on(table.treeNodeId),
    kmeansIdx: index('atlas_observation_feature_rows_kmeans_idx').on(table.kmeansClusterId),
    somIdx: index('atlas_observation_feature_rows_som_idx').on(table.somRow, table.somCol),
    communityIdx: index('atlas_observation_feature_rows_community_idx').on(table.communityId),
    ontologyGin: index('atlas_observation_feature_rows_ontology_gin').using('gin', table.ontologyClasses),
    astGin: index('atlas_observation_feature_rows_ast_gin').using('gin', table.astObservationKinds),
    extractGin: index('atlas_observation_feature_rows_extract_gin').using('gin', table.langextractClasses),
    tagsGin: index('atlas_observation_feature_rows_tags_gin').using('gin', table.flattenedTags),
  }),
);
