import { sql } from 'drizzle-orm';
import {
	boolean,
	check,
	doublePrecision,
	index,
	integer,
	jsonb,
	pgTable,
	primaryKey,
	text,
	timestamp,
} from 'drizzle-orm/pg-core';

/**
 * Derived, non-canonical OpenSpec task summaries (`EXTRACTIVE` and `ORNITH`).
 * Mirrors live PG18 `public.openspec_task_summary_v1` (26 columns, 5 indexes)
 * created by:
 *   - `drizzle/manual/20261221_openspec_task_summary_v1.sql`
 *   - `drizzle/manual/20261221_openspec_task_summary_v1_topology_columns.sql`
 */
export const openspecTaskSummaryV1 = pgTable(
	'openspec_task_summary_v1',
	{
		taskHash: text('task_hash').notNull(),
		summaryRevision: text('summary_revision').notNull(),
		canonicalTaskKeyCandidate: text('canonical_task_key_candidate'),
		sourceRef: text('source_ref').notNull(),
		changeId: text('change_id').notNull(),
		summaryKind: text('summary_kind').notNull(),
		summaryText: text('summary_text').notNull(),
		keywords: jsonb('keywords').$type<string[]>().notNull().default(sql`'[]'::jsonb`),
		triageClass: text('triage_class'),
		riskTier: integer('risk_tier'),
		clusterId: integer('cluster_id'),
		inputSha256: text('input_sha256').notNull(),
		producer: text('producer').notNull(),
		canonicalAuthority: boolean('canonical_authority').notNull().default(false),
		createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
		lspLanguage: text('lsp_language'),
		emeansCluster: integer('emeans_cluster'),
		somX: integer('som_x'),
		somY: integer('som_y'),
		topoXCosine: doublePrecision('topo_x_cosine'),
		topoYGraph: doublePrecision('topo_y_graph'),
		topoZSom: doublePrecision('topo_z_som'),
		topoWAuthority: doublePrecision('topo_w_authority'),
		featureRevision: text('feature_revision'),
		topologyRevision: text('topology_revision'),
		updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
	},
	(table) => [
		primaryKey({
			name: 'openspec_task_summary_v1_pkey',
			columns: [table.taskHash, table.summaryRevision, table.summaryKind],
		}),
		index('idx_openspec_task_summary_v1_change').on(table.changeId),
		index('idx_openspec_task_summary_v1_source').on(table.sourceRef),
		index('idx_openspec_task_summary_v1_cluster').on(table.clusterId, table.emeansCluster),
		index('idx_openspec_task_summary_v1_som')
			.on(table.somX, table.somY)
			.where(sql`${table.somX} IS NOT NULL`),
		check('openspec_task_summary_v1_canonical_authority_check', sql`${table.canonicalAuthority} = false`),
		check(
			'openspec_task_summary_v1_summary_kind_check',
			sql`${table.summaryKind} IN ('EXTRACTIVE', 'ORNITH')`,
		),
		check(
			'openspec_task_summary_v1_summary_text_check',
			sql`length(btrim(${table.summaryText})) > 0`,
		),
		check(
			'openspec_task_summary_v1_som_bounds_chk',
			sql`(${table.somX} IS NULL OR (${table.somX} >= 0 AND ${table.somX} <= 19)) AND (${table.somY} IS NULL OR (${table.somY} >= 0 AND ${table.somY} <= 19))`,
		),
		check(
			'openspec_task_summary_v1_topo_finite_chk',
			sql`COALESCE(${table.topoXCosine}, 0) NOT IN ('NaN'::float8, 'Infinity'::float8, '-Infinity'::float8) AND COALESCE(${table.topoYGraph}, 0) NOT IN ('NaN'::float8, 'Infinity'::float8, '-Infinity'::float8) AND COALESCE(${table.topoZSom}, 0) NOT IN ('NaN'::float8, 'Infinity'::float8, '-Infinity'::float8) AND COALESCE(${table.topoWAuthority}, 0) NOT IN ('NaN'::float8, 'Infinity'::float8, '-Infinity'::float8)`,
		),
	],
);

/**
 * Append-only validation receipts for OpenSpec tasks. Never closes a task on its own.
 * Mirrors live PG18 `public.openspec_task_validation_receipt_v1` (12 columns, 2 indexes)
 * created by `drizzle/manual/20261221_openspec_task_validation_receipt_v1.sql`.
 */
export const openspecTaskValidationReceiptV1 = pgTable(
	'openspec_task_validation_receipt_v1',
	{
		taskHash: text('task_hash').notNull(),
		receiptSha256: text('receipt_sha256').notNull(),
		result: text('result').notNull(),
		validatedAt: timestamp('validated_at', { withTimezone: true }).notNull(),
		validator: text('validator').notNull(),
		validationCommand: text('validation_command'),
		summaryRevision: text('summary_revision'),
		summaryKind: text('summary_kind'),
		sourceRef: text('source_ref').notNull(),
		receiptPath: text('receipt_path'),
		canonicalAuthority: boolean('canonical_authority').notNull().default(false),
		createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
	},
	(table) => [
		primaryKey({
			name: 'openspec_task_validation_receipt_v1_pkey',
			columns: [table.taskHash, table.receiptSha256],
		}),
		index('idx_openspec_task_validation_receipt_v1_validated').on(
			table.taskHash,
			table.validatedAt.desc(),
		),
		check(
			'openspec_task_validation_receipt_v1_receipt_sha256_check',
			sql`${table.receiptSha256} ~ '^sha256:[0-9a-f]{64}$'`,
		),
		check(
			'openspec_task_validation_receipt_v1_result_check',
			sql`${table.result} IN ('PASS', 'FAIL', 'NOT_RUN')`,
		),
		check(
			'openspec_task_validation_receipt_v1_summary_kind_check',
			sql`${table.summaryKind} IN ('EXTRACTIVE', 'ORNITH')`,
		),
		check(
			'openspec_task_validation_receipt_v1_canonical_authority_check',
			sql`${table.canonicalAuthority} = false`,
		),
	],
);
