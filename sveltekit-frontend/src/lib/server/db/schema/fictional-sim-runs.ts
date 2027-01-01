// DDL owner: drizzle/manual/20270101_fictional_sim_runs_v1.sql
import { sql } from 'drizzle-orm';
import { bigint, boolean, check, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { users } from '../schema-postgres.js';

export const fictionalSimRuns = pgTable(
	'fictional_sim_runs',
	{
		id: uuid('id').defaultRandom().primaryKey(),
		userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
		authority: text('authority').notNull().default('SYNTHETIC_ONLY'),
		worldSha256: text('world_sha256').notNull(),
		replaySha256: text('replay_sha256').notNull(),
		seed: bigint('seed', { mode: 'number' }).notNull(),
		actions: jsonb('actions').$type<Array<{ type: 'wait' } | { type: 'search'; nodeId: string }>>().notNull(),
		turns: integer('turns').notNull(),
		caught: boolean('caught').notNull(),
		createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
	},
	(t) => [
		uniqueIndex('fictional_sim_runs_user_replay_uidx').on(t.userId, t.replaySha256),
		index('fictional_sim_runs_user_created_idx').on(t.userId, t.createdAt.desc()),
		check('fictional_sim_runs_synthetic_only', sql`${t.authority} = 'SYNTHETIC_ONLY'`),
		check('fictional_sim_runs_world_sha', sql`${t.worldSha256} ~ '^sha256:[0-9a-f]{64}$'`),
		check('fictional_sim_runs_replay_sha', sql`${t.replaySha256} ~ '^sha256:[0-9a-f]{64}$'`),
		check('fictional_sim_runs_seed', sql`${t.seed} BETWEEN 0 AND 4294967295`),
		check('fictional_sim_runs_turns', sql`${t.turns} BETWEEN 0 AND 200`)
	]
);
