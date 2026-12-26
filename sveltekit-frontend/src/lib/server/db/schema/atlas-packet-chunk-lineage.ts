import { check, index, integer, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

/**
 * Read-side Drizzle mirror for the existing manual-DDL packet/chunk membership table.
 * DDL ownership remains in drizzle/manual/20260901_atlas_packet_chunk_lineage.sql.
 * This declaration adds no writer, migration, or identity inference.
 */
export const atlasPacketChunkLineage = pgTable('atlas_packet_chunk_lineage', {
  id: uuid('id').primaryKey().defaultRandom(),
  packetKey: text('packet_key').notNull(),
  canonicalChunkId: text('canonical_chunk_id').notNull(),
  chunkRowId: uuid('chunk_row_id').notNull(),
  sourceRef: text('source_ref').notNull(),
  sourceNamespace: text('source_namespace').notNull(),
  sourceRevision: text('source_revision'),
  membershipStatus: text('membership_status').notNull(),
  revisionStatus: text('revision_status').notNull(),
  chunkOrdinal: integer('chunk_ordinal'),
  lineageProducerRevision: text('lineage_producer_revision').notNull(),
  evidenceRefs: text('evidence_refs').array().notNull().default(sql`'{}'::text[]`),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => ({
  packetKeyIdx: index('idx_atlas_pcl_packet_key').on(table.packetKey),
  canonicalChunkIdIdx: index('idx_atlas_pcl_canonical_chunk_id').on(table.canonicalChunkId),
  sourceRefIdx: index('idx_atlas_pcl_source_ref').on(table.sourceRef),
  revisionStatusIdx: index('idx_atlas_pcl_revision_status').on(table.revisionStatus),
  provenChunkRowIdx: index('idx_atlas_pcl_chunk_row_id_proven')
    .on(table.chunkRowId)
    .where(sql`${table.revisionStatus} = 'PROVEN'`),
  membershipUnique: unique('atlas_pcl_membership_unique').on(table.packetKey, table.canonicalChunkId),
  membershipStatusCheck: check(
    'atlas_pcl_membership_status_check',
    sql`${table.membershipStatus} IN ('EXACT_SINGLE_MEMBER', 'EXACT_MULTI_MEMBER')`,
  ),
  revisionStatusCheck: check(
    'atlas_pcl_revision_status_check',
    sql`${table.revisionStatus} IN ('PROVEN', 'UNPROVEN')`,
  ),
  revisionConsistencyCheck: check(
    'atlas_pcl_revision_consistency_check',
    sql`(${table.revisionStatus} = 'PROVEN' AND ${table.sourceRevision} IS NOT NULL)
      OR (${table.revisionStatus} = 'UNPROVEN' AND ${table.sourceRevision} IS NULL)`,
  ),
}));

export type AtlasPacketChunkLineage = typeof atlasPacketChunkLineage.$inferSelect;
export type NewAtlasPacketChunkLineage = typeof atlasPacketChunkLineage.$inferInsert;
