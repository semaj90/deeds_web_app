/**
 * Phase 80: Chat Messages Schema
 * Database schema for persistent chat storage in legal_ai_db
 */

import {
    index,
    integer,
    pgEnum,
    pgTable,
    text,
    timestamp,
    uuid,
    varchar
} from 'drizzle-orm/pg-core';
import { users, cases } from './schema-postgres.js';

// Enum for chat message roles
export const chatMessageRoleEnum = pgEnum('chat_message_role', ['user', 'assistant', 'system']);

/**
 * Chat Messages Table
 * Stores all chat messages for both anonymous (migrated) and authenticated users
 */
export const chatMessages = pgTable('chat_messages', {
	id: varchar('id', { length: 255 }).primaryKey(), // msg_1735123456789_abc123
	chatId: varchar('chat_id', { length: 255 }).notNull(), // Groups messages by conversation
	userId: integer('user_id').references(() => users.id, { onDelete: 'cascade' }), // Nullable for anonymous (pre-migration)
	caseId: uuid('case_id').references(() => cases.id, { onDelete: 'set null' }), // FK to cases — nullable (non-case chats)
	role: chatMessageRoleEnum('role').notNull(), // 'user' | 'assistant' | 'system'
	content: text('content').notNull(), // Message text
	timestamp: timestamp('timestamp', { withTimezone: true }).notNull().defaultNow(), // When sent
	migratedFrom: varchar('migrated_from', { length: 255 }), // Anonymous session ID (if migrated)
	metadata: text('metadata'), // JSON string for additional data (model, tokens, etc.)
	createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
	updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
},
	(table) => ({
	chatIdIdx: index('idx_chat_messages_chat_id').on(table.chatId),
	userIdIdx: index('idx_chat_messages_user_id').on(table.userId),
	caseIdIdx: index('idx_chat_messages_case_id').on(table.caseId),
	timestampIdx: index('idx_chat_messages_timestamp').on(table.timestamp),
	migratedFromIdx: index('idx_chat_messages_migrated_from').on(table.migratedFrom)
}));

// Type exports for TypeScript
export type ChatMessage = typeof chatMessages.$inferSelect;
export type NewChatMessage = typeof chatMessages.$inferInsert;

/**
 * Chat Metadata Table (Optional - for future enhancements)
 * Stores chat-level metadata like titles, participants, case associations
 */
export const chatMetadata = pgTable('chat_metadata', {
	chatId: varchar('chat_id', { length: 255 }).primaryKey(),
	userId: integer('user_id').references(() => users.id, { onDelete: 'cascade' }).notNull(),
	title: varchar('title', { length: 500 }), // Auto-generated or user-provided
	caseId: uuid('case_id').references(() => cases.id, { onDelete: 'set null' }), // FK to cases table
	messageCount: varchar('message_count', { length: 50 }).default('0'),
	lastMessageAt: timestamp('last_message_at', { withTimezone: true }),
	isArchived: varchar('is_archived', { length: 10 }).default('false'),
	tags: text('tags'), // JSON array of tags
	createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
	updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
},
	(table) => ({
	userIdIdx: index('idx_chat_metadata_user_id').on(table.userId),
	caseIdIdx: index('idx_chat_metadata_case_id').on(table.caseId),
	lastMessageIdx: index('idx_chat_metadata_last_message').on(table.lastMessageAt)
}));

export type ChatMetadata = typeof chatMetadata.$inferSelect;
export type NewChatMetadata = typeof chatMetadata.$inferInsert;


/**
 * Tool Traces Table
 * Tracks granular execution details for each step of the RAG pipeline,
 * including success/failure status.
 */
export const toolTraces = pgTable('tool_traces', {
	id: varchar('id', { length: 255 }).primaryKey(), // trace_1735123456789_abc123
	messageId: varchar('message_id', { length: 255 }).references(() => chatMessages.id, { onDelete: 'cascade' }), // References chat_messages.id
	toolName: varchar('tool_name', { length: 255 }).notNull(), // 'qdrant_search', 'neo4j_neighbors', 'corrective_rag', etc.
	args: text('args'), // JSON string representing arguments
	resultSummary: text('result_summary'), // Summary of results or raw text
	durationMs: integer('duration_ms'), // Timing metric
	status: varchar('status', { length: 32 }).notNull().default('ok'), // ok | error | skipped
	error: text('error'), // Optional failure detail for observability
	createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
},
	(table) => ({
	messageIdIdx: index('idx_tool_traces_message_id').on(table.messageId),
	toolNameIdx: index('idx_tool_traces_tool_name').on(table.toolName),
	createdAtIdx: index('idx_tool_traces_created_at').on(table.createdAt)
}));

export type ToolTrace = typeof toolTraces.$inferSelect;
export type NewToolTrace = typeof toolTraces.$inferInsert;




