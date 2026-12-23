import { sql } from 'drizzle-orm';
import {
  pgTable, text, integer, doublePrecision, bigint, jsonb, check,
  timestamp, index, uuid, boolean, real, customType, varchar, pgEnum,
} from 'drizzle-orm/pg-core';
import { vector } from 'drizzle-orm/pg-core';
import { atlasTreeNodes } from './atlas-tree-nodes.js';

// These enums are existing PG18 types; this mirrors their live labels without
// proposing or applying DDL.
const filePurposeEnum = pgEnum('file_purpose_enum', [
  'audit', 'config', 'utility', 'core', 'test', 'demo', 'deprecated', 'archived', 'infrastructure', 'other',
]);
const thoroughnessEnum = pgEnum('thoroughness_enum', ['stub', 'outline', 'partial', 'feature_complete', 'battle_tested']);
const appCriticalityEnum = pgEnum('app_criticality_enum', ['core', 'high_risk', 'mid_tier', 'optional', 'experimental']);

const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType() {
    return 'bytea';
  },
  fromDriver(value) {
    return value as Buffer;
  },
  toDriver(value) {
    return value;
  },
});

// identity_lane values (explicit set — not a DB enum to stay migration-free)
export type AtlasIdentityLane =
  | 'qdrant_chunk'
  | 'mcp_tool_stub'
  | 'tree_node'
  | 'glyph_record'
  | 'neo4j_node'
  | 'redis_hot_key';

export const atlasPackets = pgTable('atlas_packets', {
  // Primary identity spine (canonical — Postgres is truth)
  packetId: text('packet_id').primaryKey(),
  packetUlid: text('packet_ulid'),
  packetKey: text('packet_key'),
  artifactId: text('artifact_id'),
  // col 2: populated in 58,304/61,659 rows by ingest-qdrant-to-atlas-packets.mjs
  sourceRef: text('source_ref').notNull(),
  canonicalSourceRef: text('canonical_source_ref'),
  directoryPath: text('directory_path').notNull(),
  filePath: text('file_path'),
  functionSymbol: text('function_symbol'),
  featureId: text('feature_id').notNull(),
  featureLabel: text('feature_label').notNull(),
  titleId: text('title_id'),

  // Community / topology
  communityId: integer('community_id'),
  communitySource: text('community_source'),
  communityConfidence: doublePrecision('community_confidence').default(0),
  conceptIds: text('concept_ids').array().default(sql`'{}'::text[]`),
  clusterId: integer('cluster_id'),

  // Vector
  embedding: vector('embedding', { dimensions: 768 }),

  // Content
  permissions: jsonb('permissions').default(sql`'{}'::jsonb`).notNull(),
  payload: jsonb('payload').default(sql`'{}'::jsonb`),
  metadata: jsonb('metadata').default(sql`'{}'::jsonb`),
  topology: jsonb('topology').default(sql`'{}'::jsonb`).notNull(),
  vectors: jsonb('vectors').default(sql`'{}'::jsonb`).notNull(),
  summary: text('summary'),
  byteStart: bigint('byte_start', { mode: 'number' }),
  byteEnd: bigint('byte_end', { mode: 'number' }),
  sha256: text('sha256'),

  // Source classification
  sourceKind: text('source_kind').default('codebase'),
  sourcePath: text('source_path'),
  sourceRefKey: text('source_ref_key'),
  // Canonical chunk/file hash used for exact lexical identity joins.
  // This is distinct from sha256, which is a legacy Qdrant payload hash.
  contentHash: varchar('content_hash', { length: 64 }),
  // Exact source-content revision when proven; distinct from repository/workspace revisions.
  // Applied by the additive canonical-owner revision-axes sidecar migration.
  sourceRevision: text('source_revision'),

  // Scoring
  rewardPrior: doublePrecision('reward_prior').default(0),
  pagerank: real('pagerank'),
  betweenness: real('betweenness'),
  eigenvector: real('eigenvector'),
  neo4jNodeId: text('neo4j_node_id'),
  treeNodeId: uuid('tree_node_id').references(() => atlasTreeNodes.nodeId, { onDelete: 'set null' }),
  redisCentroidKey: text('redis_centroid_key'),
  domainClass: varchar('domain_class', { length: 255 }),
  domainMemberships: text('domain_memberships').array().default(sql`'{}'::text[]`),
  primaryDomain: text('primary_domain'),
  tags: text('tags').array().notNull().default(sql`'{}'::text[]`),
  lineageVersion: text('lineage_version'),
  ledgerType: text('ledger_type'),
  canonical: boolean('canonical'),
  payloadBackfilledAt: timestamp('payload_backfilled_at', { withTimezone: true }),

  // SOM topology
  somRow: integer('som_row'),
  somCol: integer('som_col'),
  somIndex: integer('som_index'),
  kmeansCluster: integer('kmeans_cluster'),
  latent64: bytea('latent_64'),

  // Phase 110: Workspace-scoped caching + representation versioning
  workspaceId: varchar('workspace_id', { length: 256 }),
  // Workspace identity for cache scoping (can be null for legacy packets)

  workspaceRevision: integer('workspace_revision').notNull().default(0),
  // Incremented by operator when embedding model changes. Used in cache key.
  // Cache stale rejection: if current workspace_revision > cached, skip cache.
  workspaceRevisionKey: text('workspace_revision_key'),

  representationRevision: integer('representation_revision').notNull().default(0),
  // Tracks representation contract version (e.g., v1 = 384d, v2 = 768d).
  // Prevents 384d vectors being re-used when schema upgrades to 768d.

  // Representation lineage (cols 135-140 in live DB)
  // source_representation_id: lane constant for raw embedding (e.g. 'semantic_768')
  // projection_representation_id: lane constant for compressed projection (e.g. 'latent_64')
  // Actively read/written by feature-tracking-layer.ts and trace-reranker.ts.
  sourceRepresentationId: varchar('source_representation_id', { length: 32 }),
  // Registry contract digest; the legacy integer representationRevision remains independent.
  sourceRepresentationRevision: text('source_representation_revision'),
  sourceDimension: integer('source_dimension'),
  projectionRepresentationId: varchar('projection_representation_id', { length: 32 }),
  projectionDimension: integer('projection_dimension'),
  encoderRevision: text('encoder_revision'),
  somRevision: text('som_revision'),
  lineageBindingChecksum: text('lineage_binding_checksum'),
  lineageProducerRevision: text('lineage_producer_revision'),

  embeddingDigest: text('embedding_digest'),
  // SHA-256 of embedding vector (hex string). Immutable anchor.
  // Computed once at insert; used for idempotency verification and cold-storage manifest.

  // Identity lane — which topology this packet belongs to
  // qdrant_chunk: vector-backed, qdrant_point_id is set
  // mcp_tool_stub: MCP tool registration, no vector
  // tree_node / glyph_record / neo4j_node / redis_hot_key: non-vector identities
  identityLane: text('identity_lane').$type<AtlasIdentityLane>().default('qdrant_chunk'),
  qdrantPointId: text('qdrant_point_id'),
  qdrantCollection: text('qdrant_collection'),
  qdrantVectorDim: integer('qdrant_vector_dim'),
  identityConfidence: doublePrecision('identity_confidence').default(1.0),

  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow(),

  // Columns present in the live PG18 table but absent from the prior Drizzle
  // mirror. Types/defaults below were read from information_schema/pg_catalog.
  groupId: text('group_id'),
  packetUniverse: text('packet_universe').default('atlas'),
  somCluster: text('som_cluster'),
  contentEmbedding384: vector('content_embedding_384', { dimensions: 384 }),
  embeddingStatus: text('embedding_status').default('pending'),
  embeddingTimestamp: timestamp('embedding_timestamp', { withTimezone: true }),
  extractedEntities: jsonb('extracted_entities').default(sql`'[]'::jsonb`),
  keywords: text('keywords').array().default(sql`'{}'::text[]`),
  errorPattern: varchar('error_pattern', { length: 255 }),
  featureGroupId: varchar('feature_group_id', { length: 255 }),
  taxonomyLevel: integer('taxonomy_level').default(0),
  bm25IndexedAt: timestamp('bm25_indexed_at', { withTimezone: true }),
  bm25Score: real('bm25_score'),
  bm25Terms: text('bm25_terms').array(),
  pageRankScore: real('page_rank_score'),
  kmeansClusterId: integer('kmeans_cluster_id'),
  routingHints: text('routing_hints').array(),
  kCore: integer('k_core'),
  ngrams: text('ngrams').array(),
  trigrams: text('trigrams').array(),
  engrams: text('engrams').array(),
  usedConcepts: text('used_concepts').array(),
  topologCluster: integer('topolog_cluster'),
  topologConfidence: real('topolog_confidence').default(0.5),
  topologMethod: text('topolog_method').default('unassigned'),
  topologAppliedAt: timestamp('topolog_applied_at', { withTimezone: true }),
  repositoryId: uuid('repository_id'),
  directoryId: uuid('directory_id'),
  fileId: uuid('file_id'),
  moduleId: uuid('module_id'),
  symbolId: uuid('symbol_id'),
  chunkId: uuid('chunk_id'),
  recoveryLane: text('recovery_lane').default('canonical'),
  somClusterId: integer('som_cluster_id'),
  ontology: jsonb('ontology'),
  packetTypeTest: text('packet_type_test'),
  packetType: text('packet_type').default('code'),
  packetOntology: jsonb('packet_ontology').default(sql`'{"tags": [], "examples": {}, "constraints": {}, "capabilities": []}'::jsonb`),
  parentPacketKey: text('parent_packet_key'),
  relatedPackets: text('related_packets').array().default(sql`'{}'::text[]`),
  telemetry: jsonb('telemetry').default(sql`'{"failure_count": 0, "success_count": 0, "avg_latency_ms": 0, "execution_count": 0}'::jsonb`),
  embeddingEligible: boolean('embedding_eligible').notNull().default(false),
  summaryHash: text('summary_hash'),
  embeddingVersion: text('embedding_version'),
  embeddingClaimedAt: timestamp('embedding_claimed_at', { withTimezone: true }),
  embeddingClaimedBy: text('embedding_claimed_by'),
  featureEnvelope: jsonb('feature_envelope'),
  domainConfidence: doublePrecision('domain_confidence'),
  titleGeneratorVersion: text('title_generator_version').default('v1'),
  filePurpose: filePurposeEnum('file_purpose').default('other'),
  thoroughness: thoroughnessEnum('thoroughness').default('stub'),
  appCriticality: appCriticalityEnum('app_criticality').default('optional'),
  testCoveragePct: integer('test_coverage_pct').default(0),
  fileUnderstandingComputedAt: timestamp('file_understanding_computed_at'),
  fileUnderstandingMethod: text('file_understanding_method'),
  openspecId: uuid('openspec_id'),
  gsdId: uuid('gsd_id'),
  enrichmentUpdatedAt: timestamp('enrichment_updated_at'),
  somCellX: integer('som_cell_x'),
  somCellY: integer('som_cell_y'),
  astScore: real('ast_score').default(0),
  communityBoost: real('community_boost').default(1),
  rerankFeatures: jsonb('rerank_features').default(sql`'{}'::jsonb`),
  pagerankScore: real('pagerank_score').default(0),
  somDistance: real('som_distance').default(0),
  predictedDomain: text('predicted_domain'),
  classifierKind: text('classifier_kind'),
  classifierVersion: text('classifier_version'),
  pagerankRaw: real('pagerank_raw'),
  authorityScore: real('authority_score'),
  semanticAnchor: varchar('semantic_anchor', { length: 512 }).default('unknown'),
  ontologyVersion: varchar('ontology_version', { length: 64 }),
}, (table) => ({
  identityIdx: index('idx_atlas_packets_identity').on(table.packetKey, table.sourceRef, table.featureId, table.directoryPath),
  sourceRefIdx: index('idx_atlas_packets_source_feature').on(table.sourceRef, table.featureId),
  packetUlidIdx: index('idx_atlas_packets_packet_ulid').on(table.packetUlid),
  titleIdIdx: index('idx_atlas_packets_title_id').on(table.titleId),
  canonicalSourceRefIdx: index('idx_atlas_packets_canonical_source_ref').on(table.canonicalSourceRef),
  directoryIdx: index('idx_atlas_packets_directory_path').on(table.directoryPath),
  directoryFeatureIdx: index('idx_atlas_packets_directory_feature').on(table.directoryPath, table.featureId),
  clusterIdIdx: index('idx_atlas_packets_cluster_id').on(table.clusterId),
  permissionsGin: index('idx_atlas_packets_permissions_gin').using('gin', table.permissions),
  payloadGin: index('idx_atlas_packets_payload_gin').using('gin', table.payload),
  metadataGin: index('idx_atlas_packets_metadata_gin').using('gin', table.metadata),
  topologyGin: index('idx_atlas_packets_topology_gin').using('gin', table.topology),
  vectorsGin: index('idx_atlas_packets_vectors_gin').using('gin', table.vectors),
  identityLaneIdx: index('idx_atlas_packets_identity_lane').on(table.identityLane),
  qdrantPointIdIdx: index('idx_atlas_packets_qdrant_point_id').on(table.qdrantPointId),
  pagerankIdx: index('idx_atlas_packets_pagerank').on(table.pagerank),
  betweennessIdx: index('idx_atlas_packets_betweenness').on(table.betweenness),
  eigenvectorIdx: index('idx_atlas_packets_eigenvector').on(table.eigenvector),
  neo4jNodeIdIdx: index('idx_atlas_packets_neo4j_node_id').on(table.neo4jNodeId),
  treeNodeIdIdx: index('idx_atlas_packets_tree_node_id').on(table.treeNodeId),
  redisCentroidKeyIdx: index('idx_atlas_packets_redis_centroid_key').on(table.redisCentroidKey),
  rewardPriorIdx: index('idx_atlas_packets_reward_prior').on(sql`${table.rewardPrior} DESC`),
  communityConfIdx: index('idx_atlas_packets_community_confidence').on(sql`${table.communityConfidence} DESC`),
  workspaceRevisionIdx: index('idx_atlas_packets_workspace_revision').on(table.workspaceRevision),
  workspaceRevisionKeySourceIdx: index('idx_atlas_packets_workspace_revision_key_source')
    .on(table.workspaceRevisionKey, table.sourceRef)
    .where(sql`${table.workspaceRevisionKey} IS NOT NULL AND ${table.sourceRef} IS NOT NULL`),
  lineageBindingChecksumIdx: index('idx_atlas_packets_lineage_binding_checksum')
    .on(table.lineageBindingChecksum)
    .where(sql`${table.lineageBindingChecksum} IS NOT NULL`),
  sourceRevisionIdx: index('idx_atlas_packets_source_revision')
    .on(table.sourceRevision)
    .where(sql`${table.sourceRevision} IS NOT NULL`),
  representationRevisionIdx: index('idx_atlas_packets_representation_revision').on(table.representationRevision),
  sourceRepresentationRevisionCheck: check('atlas_packets_source_representation_revision_v1_check',
    sql`${table.sourceRepresentationRevision} IS NULL OR
      (${table.sourceRepresentationId} IS NOT NULL AND btrim(${table.sourceRepresentationId}) <> '' AND
       ${table.sourceRepresentationRevision} ~ '^sha256:[0-9a-f]{64}$')`),
  embeddingDigestIdx: index('idx_atlas_packets_embedding_digest').on(table.embeddingDigest),
  updatedAtIdx: index('idx_atlas_packets_updated_at').on(sql`${table.updatedAt} DESC`),
  createdAtIdx: index('idx_atlas_packets_created_at').on(sql`${table.createdAt} DESC`),
}));

export type AtlasPacket = typeof atlasPackets.$inferSelect;
export type NewAtlasPacket = typeof atlasPackets.$inferInsert;
