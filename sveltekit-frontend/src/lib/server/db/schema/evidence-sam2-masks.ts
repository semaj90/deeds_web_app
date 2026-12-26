import { sql } from 'drizzle-orm';
import { check, doublePrecision, index, integer, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { evidence } from '../schema-postgres.js';

/**
 * Lineage for stored SAM 2 masks. DDL: drizzle/manual/20261226_evidence_sam2_masks_v1_PROPOSAL.sql.
 * Nothing writes to this table yet, and the SAM 2 stage is off unless SAM2_ENABLED=1.
 */
export const evidenceSam2Masks = pgTable('evidence_sam2_masks', {
	maskId: uuid('mask_id').primaryKey().defaultRandom(),
	evidenceId: uuid('evidence_id').references(() => evidence.id, { onDelete: 'set null' }),
	sourceRevision: text('source_revision').notNull(),
	maskObjectKey: text('mask_object_key').notNull(),
	maskSha256: text('mask_sha256').notNull(),
	targetBoxIndex: integer('target_box_index').notNull(),
	sourceDetectionIndex: integer('source_detection_index'),
	label: text('label').notNull(),
	iouScore: doublePrecision('iou_score').notNull(),
	runnerVersion: text('runner_version').notNull(),
	checkpointSha256: text('checkpoint_sha256').notNull(),
	createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
}, (table) => [
	uniqueIndex('evidence_sam2_masks_run_box_uidx').on(table.evidenceId, table.sourceRevision, table.checkpointSha256, table.runnerVersion, table.targetBoxIndex),
	index('evidence_sam2_masks_object_key_idx').on(table.maskObjectKey),
	check('evidence_sam2_masks_source_revision_check', sql`${table.sourceRevision} ~ '^sha256:[a-f0-9]{64}$'`),
	check('evidence_sam2_masks_mask_sha256_check', sql`${table.maskSha256} ~ '^[a-f0-9]{64}$'`),
	check('evidence_sam2_masks_object_key_check', sql`${table.maskObjectKey} = 'derived/sam2/' || ${table.maskSha256} || '.png'`),
	check('evidence_sam2_masks_checkpoint_check', sql`${table.checkpointSha256} ~ '^[a-f0-9]{64}$'`),
	check('evidence_sam2_masks_box_index_check', sql`${table.targetBoxIndex} >= 0 AND (${table.sourceDetectionIndex} IS NULL OR ${table.sourceDetectionIndex} >= 0)`),
	check('evidence_sam2_masks_iou_check', sql`${table.iouScore} >= 0 AND ${table.iouScore} <= 1`),
	check('evidence_sam2_masks_label_check', sql`length(${table.label}) BETWEEN 1 AND 256`)
]);
