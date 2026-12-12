-- HISTORICAL BASE-TABLE DDL — APPLIED to legal_ai_db on 2026-12-11.
-- Retained under its original filename for traceability; DO NOT RERUN.
-- The table now has 28 columns after 20261211_batch_queue_receipts_alignment_v1.sql.
-- Purpose: append-only receipt rows for scratch batch-queue runs (scripts/atlas/batch-queue-receipt-v1.mjs).
-- Canonical=false. task_id is the exact workboard taskKey and is NOT a foreign key to kanban_tasks,
-- because identity may be unresolved. Rows never overwrite a prior receipt.
-- The rollback-rehearsal note below is historical; this file is not an apply command.

CREATE TABLE IF NOT EXISTS atlas_batch_queue_receipts (
  receipt_id        uuid        NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  schema_version    text        NOT NULL CHECK (schema_version = 'atlas.batch-queue-receipt.v1'),
  generated_at      timestamptz NOT NULL,
  workboard_sha256  text        NOT NULL CHECK (workboard_sha256 ~ '^sha256:[0-9a-f]{64}$'),
  receipt_sha256    text        NOT NULL CHECK (receipt_sha256 ~ '^sha256:[0-9a-f]{64}$'),
  pool_size         integer     NOT NULL CHECK (pool_size BETWEEN 1 AND 3),
  queued            integer     NOT NULL CHECK (queued >= 0),
  preview_built     integer     NOT NULL CHECK (preview_built >= 0),
  blocked           integer     NOT NULL CHECK (blocked >= 0),
  writes_performed  integer     NOT NULL CHECK (writes_performed = 0),
  canonical         boolean     NOT NULL DEFAULT false CHECK (canonical = false),
  outcomes          jsonb       NOT NULL CHECK (jsonb_typeof(outcomes) = 'array'),
  created_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT atlas_batch_queue_receipts_sha_unique UNIQUE (receipt_sha256)
);

CREATE INDEX IF NOT EXISTS atlas_batch_queue_receipts_generated_idx
  ON atlas_batch_queue_receipts (generated_at DESC);

-- Post-checks (read-only, run after apply):
--   SELECT count(*) FROM atlas_batch_queue_receipts;            -- expect 0 before first insert
--   SELECT indexname FROM pg_indexes WHERE tablename = 'atlas_batch_queue_receipts';
--   SELECT conname FROM pg_constraint WHERE conrelid = 'atlas_batch_queue_receipts'::regclass;
