import { sql } from 'drizzle-orm';
import {
	bigint,
	boolean,
	check,
	foreignKey,
	index,
	integer,
	jsonb,
	pgTable,
	primaryKey,
	text,
	timestamp,
	uniqueIndex,
	vector,
} from 'drizzle-orm/pg-core';

/**
 * Drizzle mirrors for the already-applied OpenSpec evidence ledger and its
 * retrieval indexes. This file describes the schema; it does not apply DDL,
 * import task rows, or promote evidence.
 */
export const openspecChanges = pgTable(
	'openspec_changes',
	{
		changeId: text('change_id').primaryKey(),
		path: text('path').notNull(),
		proposalHash: text('proposal_hash'),
		designHash: text('design_hash'),
		tasksHash: text('tasks_hash').notNull(),
		workspaceRevision: text('workspace_revision').notNull(),
		status: text('status').notNull().default('ACTIVE'),
		inventory: jsonb('inventory').$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
		updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
	},
	(table) => [
		uniqueIndex('openspec_changes_path_key').on(table.path),
		check('openspec_changes_status_check', sql`${table.status} IN ('ACTIVE', 'ARCHIVED', 'SUPERSEDED')`),
	],
);

export const openspecTasks = pgTable(
	'openspec_tasks',
	{
		id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
		canonicalTaskKey: text('canonical_task_key').notNull(),
		authorityScope: text('authority_scope').notNull(),
		declaredTaskId: text('declared_task_id'),
		identityKind: text('identity_kind').notNull(),
		lifecycleState: text('lifecycle_state').notNull().default('ACTIVE'),
		currentRevision: bigint('current_revision', { mode: 'number' }).notNull().default(1),
		firstSeenAt: timestamp('first_seen_at', { withTimezone: true }).notNull().defaultNow(),
		lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
		finalizedAt: timestamp('finalized_at', { withTimezone: true }),
		archivedAt: timestamp('archived_at', { withTimezone: true }),
		changeId: text('change_id').notNull(),
		taskId: text('task_id').notNull(),
		taskRef: text('task_ref').notNull(),
		taskText: text('task_text').notNull(),
		taskHash: text('task_hash').notNull(),
		declaredChecked: boolean('declared_checked').notNull(),
		taskIdStatus: text('task_id_status').notNull(),
		workspaceRevision: text('workspace_revision').notNull(),
		ownerChangeId: text('owner_change_id'),
	},
	(table) => [
		uniqueIndex('openspec_tasks_canonical_task_key_key').on(table.canonicalTaskKey),
		uniqueIndex('openspec_tasks_change_id_task_id_key').on(table.changeId, table.taskId),
		uniqueIndex('openspec_tasks_task_ref_key').on(table.taskRef),
		index('openspec_tasks_workspace_revision_idx').on(table.workspaceRevision, table.changeId, table.declaredChecked),
		index('openspec_tasks_task_text_trgm_idx').using('gin', sql`${table.taskText} gin_trgm_ops`),
		foreignKey({ name: 'openspec_tasks_change_id_fkey', columns: [table.changeId], foreignColumns: [openspecChanges.changeId] }),
		check('openspec_tasks_identity_kind_check', sql`${table.identityKind} IN ('DECLARED_TASK_ID', 'MIGRATION_KEY', 'GATE_ID', 'REQUIREMENT_ID', 'STABLE_ANCHOR', 'DERIVED')`),
		check('openspec_tasks_lifecycle_state_check', sql`${table.lifecycleState} IN ('ACTIVE', 'FINALIZED', 'SUPERSEDED', 'ARCHIVED')`),
		check('openspec_tasks_current_revision_check', sql`${table.currentRevision} >= 1`),
		check('openspec_tasks_task_id_status_check', sql`${table.taskIdStatus} IN ('STABLE', 'TASK_ID_MISSING', 'DUPLICATE')`),
	],
);

export const openspecDependencies = pgTable(
	'openspec_dependencies',
	{
		fromChangeId: text('from_change_id').notNull(),
		fromTaskId: text('from_task_id').notNull(),
		toChangeId: text('to_change_id').notNull(),
		toTaskId: text('to_task_id').notNull(),
		edgeType: text('edge_type').notNull(),
		sourceRef: text('source_ref'),
	},
	(table) => [
		primaryKey({ name: 'openspec_dependencies_pkey', columns: [table.fromChangeId, table.fromTaskId, table.toChangeId, table.toTaskId, table.edgeType] }),
		foreignKey({ name: 'openspec_dependencies_from_task_fkey', columns: [table.fromChangeId, table.fromTaskId], foreignColumns: [openspecTasks.changeId, openspecTasks.taskId] }),
	],
);

export const evidenceReceipts = pgTable(
	'evidence_receipts',
	{
		evidenceId: text('evidence_id').primaryKey(),
		schemaVersion: text('schema_version').notNull(),
		evidenceType: text('evidence_type').notNull(),
		changeId: text('change_id').notNull(),
		taskId: text('task_id').notNull(),
		claim: text('claim').notNull(),
		gitCommit: text('git_commit'),
		workspaceRevision: text('workspace_revision').notNull(),
		sourceRevision: text('source_revision'),
		graphRevision: text('graph_revision'),
		representationRevision: text('representation_revision'),
		producer: text('producer').notNull(),
		command: text('command'),
		inputs: jsonb('inputs').$type<unknown[]>().notNull().default(sql`'[]'::jsonb`),
		observedAt: timestamp('observed_at', { withTimezone: true }).notNull(),
		exitCode: integer('exit_code'),
		assertions: jsonb('assertions').$type<unknown[]>().notNull().default(sql`'[]'::jsonb`),
		outputs: jsonb('outputs').$type<unknown[]>().notNull().default(sql`'[]'::jsonb`),
		checksum: text('checksum').notNull(),
		verifier: text('verifier'),
		readback: jsonb('readback').$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
		verdict: text('verdict').notNull(),
	},
	(table) => [
		uniqueIndex('evidence_receipts_checksum_key').on(table.checksum),
		index('evidence_receipts_task_revision_idx').on(table.changeId, table.taskId, table.workspaceRevision, table.verdict),
		index('evidence_receipts_state_revision_idx').on(table.verdict, table.workspaceRevision, table.changeId, table.taskId),
		index('evidence_receipts_claim_fts_idx').using('gin', sql`to_tsvector('simple', ${table.claim})`),
		check('evidence_receipts_verdict_check', sql`${table.verdict} IN ('PROVEN', 'PARTIAL', 'BLOCKED', 'FAILED', 'STALE')`),
	],
);

export const taskEvidence = pgTable(
	'task_evidence',
	{
		changeId: text('change_id').notNull(),
		taskId: text('task_id').notNull(),
		evidenceId: text('evidence_id').notNull(),
		predicate: text('predicate').notNull(),
		relation: text('relation').notNull(),
	},
	(table) => [
		primaryKey({ name: 'task_evidence_pkey', columns: [table.changeId, table.taskId, table.evidenceId, table.predicate] }),
		foreignKey({ name: 'task_evidence_evidence_id_fkey', columns: [table.evidenceId], foreignColumns: [evidenceReceipts.evidenceId] }),
		foreignKey({ name: 'task_evidence_change_id_task_id_fkey', columns: [table.changeId, table.taskId], foreignColumns: [openspecTasks.changeId, openspecTasks.taskId] }),
	],
);

export const openspecEvidenceChunks = pgTable(
	'openspec_evidence_chunks',
	{
		chunkId: text('chunk_id').primaryKey(),
		canonicalId: text('canonical_id').notNull(),
		changeId: text('change_id').notNull(),
		taskId: text('task_id').notNull(),
		evidenceId: text('evidence_id'),
		content: text('content').notNull(),
		embedding: vector('embedding', { dimensions: 768 }),
		workspaceRevision: text('workspace_revision').notNull(),
		sourceRevision: text('source_revision'),
		representationRevision: text('representation_revision').notNull().default('semantic_768'),
		checksum: text('checksum').notNull(),
	},
	(table) => [
		uniqueIndex('openspec_evidence_chunks_checksum_key').on(table.checksum),
		index('openspec_evidence_chunks_metadata_idx').on(table.changeId, table.taskId, table.workspaceRevision, table.representationRevision),
		index('openspec_evidence_chunks_embedding_hnsw_idx')
			.using('hnsw', table.embedding.op('vector_cosine_ops'))
			.where(sql`${table.embedding} IS NOT NULL`),
		index('openspec_evidence_chunks_content_fts_idx').using('gin', sql`to_tsvector('simple', ${table.content})`),
		foreignKey({ name: 'openspec_evidence_chunks_evidence_id_fkey', columns: [table.evidenceId], foreignColumns: [evidenceReceipts.evidenceId] }),
		foreignKey({ name: 'openspec_evidence_chunks_change_id_task_id_fkey', columns: [table.changeId, table.taskId], foreignColumns: [openspecTasks.changeId, openspecTasks.taskId] }),
	],
);
