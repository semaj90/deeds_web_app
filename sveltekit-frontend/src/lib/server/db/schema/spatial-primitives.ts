/** Mirrors drizzle/manual/20270101_spatial_primitives_v1.sql. Derived, rebuildable data; never evidence. */
import { customType, doublePrecision, integer, jsonb, pgTable, pgView, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import { evidence } from '../schema-postgres.js';

const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => 'bytea' });

export const spatialPrimitivesV1 = pgTable(
	'spatial_primitives_v1',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		evidenceId: uuid('evidence_id')
			.notNull()
			.references(() => evidence.id, { onDelete: 'cascade' }),
		sourceRevision: text('source_revision').notNull(),
		worldRevision: text('world_revision').notNull(),
		coordinateFrame: text('coordinate_frame').notNull(),
		geometryClass: text('geometry_class').notNull(),
		modelId: text('model_id').notNull(),
		modelRevision: text('model_revision').notNull(),
		depthSha256: text('depth_sha256').notNull(),
		parameterRevision: text('parameter_revision').notNull(),
		parameters: jsonb('parameters').notNull(),
		bounds: jsonb('bounds').notNull(),
		vertexCount: integer('vertex_count').notNull(),
		triangleCount: integer('triangle_count').notNull(),
		artifact: bytea('artifact').notNull(),
		artifactSha256: text('artifact_sha256').notNull(),
		createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
	},
	(t) => [
		unique('spatial_primitives_v1_identity_uq').on(
			t.evidenceId,
			t.sourceRevision,
			t.modelRevision,
			t.parameterRevision,
			t.artifactSha256
		)
	]
);

/** Read-only view (20270101_spatial_primitive_vertices_v1.sql): vertices decoded from `artifact`. */
export const spatialPrimitiveVerticesV1 = pgView('spatial_primitive_vertices_v1', {
	primitiveId: uuid('primitive_id').notNull(),
	evidenceId: uuid('evidence_id').notNull(),
	coordinateFrame: text('coordinate_frame').notNull(),
	ordinal: integer('ordinal').notNull(),
	qx: integer('qx').notNull(),
	qy: integer('qy').notNull(),
	qz: integer('qz').notNull(),
	flags: integer('flags').notNull(),
	x: doublePrecision('x').notNull(),
	y: doublePrecision('y').notNull(),
	z: doublePrecision('z').notNull()
}).existing();
