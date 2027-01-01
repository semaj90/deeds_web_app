// DDL owner: drizzle/manual/20270101_case_location_observations_v2.sql (append-only; CHECKs and triggers live there)
import { doublePrecision, index, integer, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import { cases, evidence, users } from '../schema-postgres.js';

export const caseLocationObservations = pgTable(
	'case_location_observations',
	{
		id: uuid('id').defaultRandom().primaryKey(),
		caseId: uuid('case_id').notNull().references(() => cases.id, { onDelete: 'restrict' }),
		evidenceId: uuid('evidence_id').notNull().references(() => evidence.id, { onDelete: 'restrict' }),
		kind: text('kind').notNull(),
		reportType: text('report_type').notNull(),
		observedAt: timestamp('observed_at', { withTimezone: true }),
		accuracyM: doublePrecision('accuracy_m'),
		sourceRevision: text('source_revision').notNull(),
		latitude: doublePrecision('latitude'),
		longitude: doublePrecision('longitude'),
		mention: text('mention'),
		startChar: integer('start_char'),
		endChar: integer('end_char'),
		textSha256: text('text_sha256'),
		analysisRevision: text('analysis_revision'),
		producer: text('producer').notNull(),
		observationSha256: text('observation_sha256').notNull(),
		createdBy: integer('created_by').notNull().references(() => users.id, { onDelete: 'restrict' }),
		createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
	},
	(t) => [
		unique('case_location_observations_case_key').on(t.id, t.caseId),
		unique('case_location_observations_replay_key').on(t.caseId, t.observationSha256),
		index('case_location_observations_case_idx').on(t.caseId, t.createdAt.desc())
	]
);

export const caseLocationDecisions = pgTable(
	'case_location_decisions',
	{
		id: uuid('id').defaultRandom().primaryKey(),
		caseId: uuid('case_id').notNull().references(() => cases.id, { onDelete: 'restrict' }),
		observationId: uuid('observation_id'),
		decision: text('decision').notNull(),
		latitude: doublePrecision('latitude'),
		longitude: doublePrecision('longitude'),
		reason: text('reason').notNull(),
		reviewerId: integer('reviewer_id').notNull().references(() => users.id, { onDelete: 'restrict' }),
		decidedAt: timestamp('decided_at', { withTimezone: true }).notNull().defaultNow()
	},
	(t) => [index('case_location_decisions_case_idx').on(t.caseId, t.decidedAt.desc(), t.id.desc())]
);
