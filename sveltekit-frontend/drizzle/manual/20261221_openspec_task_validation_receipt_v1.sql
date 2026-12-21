-- openspec_task_validation_receipt_v1: additive, append-only validation receipts for OpenSpec tasks.
-- PRE-IMAGE: table does not exist; no existing table altered. A receipt never closes a task.
-- Upsert: INSERT ... ON CONFLICT (task_hash, receipt_sha256) DO NOTHING (repeat = no-op; newer receipt = new row).
CREATE TABLE IF NOT EXISTS openspec_task_validation_receipt_v1 (
  task_hash text NOT NULL,
  receipt_sha256 text NOT NULL CHECK (receipt_sha256 ~ '^sha256:[0-9a-f]{64}$'),
  result text NOT NULL CHECK (result IN ('PASS','FAIL','NOT_RUN')),
  validated_at timestamptz NOT NULL,
  validator text NOT NULL,
  validation_command text,
  summary_revision text,
  summary_kind text CHECK (summary_kind IN ('EXTRACTIVE','ORNITH')),
  source_ref text NOT NULL,
  receipt_path text,
  canonical_authority boolean NOT NULL DEFAULT false CHECK (canonical_authority = false),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (task_hash, receipt_sha256)
);
CREATE INDEX IF NOT EXISTS idx_openspec_task_validation_receipt_v1_validated ON openspec_task_validation_receipt_v1 (task_hash, validated_at DESC);
-- POST-CHECK: SELECT count(*) FROM openspec_task_validation_receipt_v1; -- expect 0
