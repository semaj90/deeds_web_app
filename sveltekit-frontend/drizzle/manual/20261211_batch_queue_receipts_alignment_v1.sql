-- Additive alignment for the existing atlas_batch_queue_receipts table.
-- Target: PostgreSQL 18 legal_ai_db, public.atlas_batch_queue_receipts.
-- APPLIED to legal_ai_db on 2026-12-11 after operator authorization.
-- Preimage: 13-column table, 25 constraints, 3 indexes, 0 rows; all target
-- columns absent. Scratch BEGIN/ROLLBACK rehearsal completed first.
-- Independent readback: 28 columns, 26 validated constraints, 3 indexes,
-- 0 rows. The training_eligible NOT NULL constraint accounts for the extra
-- constraint. No receipt row was inserted. Do not rerun this file.
-- Missing revisions remain NULL; no identities or checksums are synthesized.
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

ALTER TABLE public.atlas_batch_queue_receipts
  ADD COLUMN workspace_revision text,
  ADD COLUMN source_revision_set_checksum text,
  ADD COLUMN candidate_snapshot_revision text,
  ADD COLUMN ordinal_map_checksum text,
  ADD COLUMN representation_id text,
  ADD COLUMN representation_revision text,
  ADD COLUMN embedding_model_revision text,
  ADD COLUMN graph_revision text,
  ADD COLUMN ontology_revision text,
  ADD COLUMN feature_schema_revision text,
  ADD COLUMN feature_snapshot_checksum text,
  ADD COLUMN context_manifest_checksum text,
  ADD COLUMN topk_receipt_checksum text,
  ADD COLUMN validation_receipt_checksum text,
  ADD COLUMN training_eligible boolean NOT NULL DEFAULT false;
