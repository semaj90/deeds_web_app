import { sql } from 'drizzle-orm';
import { check, customType, index, integer, jsonb, pgTable, smallint, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { cases } from '../schema-postgres.js';

/** Case scene object bytes in SeaweedFS; separate from both legal evidence and Atlas code artifacts. */
export const sceneAssets = pgTable('scene_assets', {
	assetId: uuid('asset_id').primaryKey().defaultRandom(),
	caseId: uuid('case_id').notNull().references(() => cases.id, { onDelete: 'restrict' }),
	sceneId: uuid('scene_id').notNull(),
	format: text('format').notNull(),
	sha256: text('sha256').notNull(),
	byteLength: integer('byte_length').notNull(),
	contentType: text('content_type').notNull(),
	bucket: text('bucket').notNull(),
	objectKey: text('object_key').notNull(),
	createdBy: integer('created_by').notNull(),
	createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
}, (table) => [
	uniqueIndex('scene_assets_case_scene_sha_uq').on(table.caseId, table.sceneId, table.sha256),
	uniqueIndex('scene_assets_bucket_object_key_uq').on(table.bucket, table.objectKey),
	index('scene_assets_case_scene_idx').on(table.caseId, table.sceneId),
	check('scene_assets_format_ck', sql`${table.format} in ('GLB', 'SOG', 'PNG', 'WEBP', 'MOTION_GLB')`),
	check('scene_assets_sha256_ck', sql`${table.sha256} ~ '^[0-9a-f]{64}$'`),
	check('scene_assets_byte_length_ck', sql`${table.byteLength} > 0 and ${table.byteLength} <= 67108864`),
	check('scene_assets_content_type_ck', sql`(${table.format} = 'GLB' and ${table.contentType} = 'model/gltf-binary') or (${table.format} = 'SOG' and ${table.contentType} = 'application/vnd.parent-atlas.streamed-sog+json') or (${table.format} = 'PNG' and ${table.contentType} = 'image/png') or (${table.format} = 'WEBP' and ${table.contentType} = 'image/webp') or (${table.format} = 'MOTION_GLB' and ${table.contentType} = 'model/gltf-binary')`)
]);

const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => 'bytea' });

/** Editable search fields for a scene asset; `scene_assets` itself rejects UPDATE. Never evidence. */
export const sceneAssetMeshMetadata = pgTable('scene_asset_mesh_metadata', {
	assetId: uuid('asset_id').primaryKey().references(() => sceneAssets.assetId, { onDelete: 'restrict' }),
	label: text('label').notNull(),
	taxonomyCode: smallint('taxonomy_code').notNull(),
	taxonomyIds: text('taxonomy_ids').array().notNull().default(sql`'{}'::text[]`),
	authoring: jsonb('authoring').$type<{
		schema: 'atlas.scene-asset-authoring.v1';
		paletteId: string | null;
		parts: Array<{
			partId: string;
			taxonomyId: string;
			primitiveId: string;
			parameters: [number, number, number];
			colorHex: string;
			materialId: string | null;
			shaderId: string | null;
			transform?: {
				position: [number, number, number];
				quaternion: [number, number, number, number];
				scale: [number, number, number];
			};
		}>;
	}>().notNull().default(sql`'{"schema":"atlas.scene-asset-authoring.v1","paletteId":null,"parts":[]}'::jsonb`),
	lod: smallint('lod').notNull(),
	triangleCount: integer('triangle_count').notNull(),
	featureMask: bytea('feature_mask').notNull().default(sql`decode(repeat('00', 32), 'hex')`),
	updatedBy: integer('updated_by').notNull(),
	updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
}, (table) => [
	index('scene_asset_mesh_metadata_label_idx').on(table.label),
	index('scene_asset_mesh_metadata_taxonomy_ids_gin_idx').using('gin', table.taxonomyIds),
	index('scene_asset_mesh_metadata_authoring_gin_idx').using('gin', table.authoring),
	check('scene_asset_mesh_metadata_label_ck', sql`${table.label} = btrim(${table.label}) and char_length(${table.label}) between 1 and 120`),
	check('scene_asset_mesh_metadata_taxonomy_ck', sql`${table.taxonomyCode} between 0 and 255`),
	check('scene_asset_mesh_metadata_taxonomy_ids_ck', sql`cardinality(${table.taxonomyIds}) <= 64 and array_position(${table.taxonomyIds}, null) is null`),
	check('scene_asset_mesh_metadata_authoring_ck', sql`${table.authoring}->>'schema' = 'atlas.scene-asset-authoring.v1' and jsonb_typeof(${table.authoring}->'parts') = 'array' and jsonb_array_length(${table.authoring}->'parts') <= 128`),
	check('scene_asset_mesh_metadata_lod_ck', sql`${table.lod} between 0 and 2`),
	check('scene_asset_mesh_metadata_triangles_ck', sql`${table.triangleCount} > 0`),
	check('scene_asset_mesh_metadata_mask_ck', sql`octet_length(${table.featureMask}) = 32`)
]);
