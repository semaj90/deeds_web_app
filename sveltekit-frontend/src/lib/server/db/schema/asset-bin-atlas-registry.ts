/**
 * Zero-DDL Drizzle ORM read/select mirror for live PostgreSQL 18.7 tables created by
 * `drizzle/manual/20261228_asset_bin_atlas_registry_v1_PROPOSAL.sql`:
 *   - `public.asset_bin_buckets_v1`
 *   - `public.asset_registry_entries_v1`
 *
 * Matches `src/routes/api/reconstruction/asset-registry/+server.ts` column-for-column.
 * Do NOT run `drizzle-kit push` against live data; apply SQL changes strictly via reviewed migrations.
 */
import { sql } from 'drizzle-orm';
import {
	bigint,
	customType,
	integer,
	jsonb,
	pgTable,
	smallint,
	text,
	timestamp,
	uuid
} from 'drizzle-orm/pg-core';

const tsvector = customType<{ data: string }>({
	dataType() {
		return 'tsvector';
	}
});

export const assetBinBucketsV1 = pgTable('asset_bin_buckets_v1', {
	bucketId: text('bucket_id').primaryKey(),
	bucketName: text('bucket_name').notNull().default('atlas-artifacts'),
	objectKey: text('object_key').notNull(),
	format: text('format').notNull(),
	gridRows: integer('grid_rows').notNull(),
	gridCols: integer('grid_cols').notNull(),
	tileWidthPx: integer('tile_width_px'),
	tileHeightPx: integer('tile_height_px'),
	bpp: smallint('bpp'),
	strideBytes: integer('stride_bytes'),
	totalBytes: bigint('total_bytes', { mode: 'number' }).notNull(),
	sha256: text('sha256').notNull(),
	metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
	createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
});

export const assetRegistryEntriesV1 = pgTable('asset_registry_entries_v1', {
	entryKey: text('entry_key').primaryKey(),
	assetKind: text('asset_kind').notNull(),
	format: text('format').notNull(),
	label: text('label').notNull(),
	renderer: text('renderer').notNull().default('both'),
	sourceUri: text('source_uri').notNull(),
	sha256: text('sha256').notNull(),
	bucketId: text('bucket_id').references(() => assetBinBucketsV1.bucketId, { onDelete: 'set null' }),
	sceneAssetId: uuid('scene_asset_id'),
	primitiveSlug: text('primitive_slug'),
	blueprintName: text('blueprint_name'),
	ontologyConceptId: text('ontology_concept_id'),
	atlasRow: integer('atlas_row'),
	atlasCol: integer('atlas_col'),
	byteOffset: bigint('byte_offset', { mode: 'number' }),
	byteLength: bigint('byte_length', { mode: 'number' }).notNull().default(0),
	widthPx: integer('width_px'),
	heightPx: integer('height_px'),
	bpp: smallint('bpp'),
	triCount: integer('tri_count'),
	tags: text('tags').array().notNull().default(sql`'{}'::text[]`),
	metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
	searchTsv: tsvector('search_tsv'),
	createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
});

export type AssetBinBucketRowV1 = typeof assetBinBucketsV1.$inferSelect;
export type AssetRegistryEntryRowV1 = typeof assetRegistryEntriesV1.$inferSelect;

/** Explicit read-only projection matching `GET /api/reconstruction/asset-registry` (omits `search_tsv`). */
export const ASSET_REGISTRY_SELECT_V1 = {
	entryKey: assetRegistryEntriesV1.entryKey,
	assetKind: assetRegistryEntriesV1.assetKind,
	format: assetRegistryEntriesV1.format,
	label: assetRegistryEntriesV1.label,
	renderer: assetRegistryEntriesV1.renderer,
	sourceUri: assetRegistryEntriesV1.sourceUri,
	sha256: assetRegistryEntriesV1.sha256,
	bucketId: assetRegistryEntriesV1.bucketId,
	sceneAssetId: assetRegistryEntriesV1.sceneAssetId,
	primitiveSlug: assetRegistryEntriesV1.primitiveSlug,
	blueprintName: assetRegistryEntriesV1.blueprintName,
	ontologyConceptId: assetRegistryEntriesV1.ontologyConceptId,
	atlasRow: assetRegistryEntriesV1.atlasRow,
	atlasCol: assetRegistryEntriesV1.atlasCol,
	byteOffset: assetRegistryEntriesV1.byteOffset,
	byteLength: assetRegistryEntriesV1.byteLength,
	widthPx: assetRegistryEntriesV1.widthPx,
	heightPx: assetRegistryEntriesV1.heightPx,
	bpp: assetRegistryEntriesV1.bpp,
	triCount: assetRegistryEntriesV1.triCount,
	tags: assetRegistryEntriesV1.tags,
	metadata: assetRegistryEntriesV1.metadata,
	createdAt: assetRegistryEntriesV1.createdAt
} as const;

export const ASSET_BIN_BUCKET_SELECT_V1 = {
	bucketId: assetBinBucketsV1.bucketId,
	bucketName: assetBinBucketsV1.bucketName,
	objectKey: assetBinBucketsV1.objectKey,
	format: assetBinBucketsV1.format,
	gridRows: assetBinBucketsV1.gridRows,
	gridCols: assetBinBucketsV1.gridCols,
	tileWidthPx: assetBinBucketsV1.tileWidthPx,
	tileHeightPx: assetBinBucketsV1.tileHeightPx,
	strideBytes: assetBinBucketsV1.strideBytes
} as const;
