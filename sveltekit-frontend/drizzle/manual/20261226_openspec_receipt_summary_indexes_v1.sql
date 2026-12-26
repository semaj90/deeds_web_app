-- Additive read-path indexes for OpenSpec task summary triage and receipt lookup.
-- Live apply must use CREATE INDEX CONCURRENTLY IF NOT EXISTS outside a transaction.
-- No rows are modified; no indexes are dropped.

CREATE INDEX IF NOT EXISTS openspec_task_summary_change_triage_kind_idx
  ON public.openspec_task_summary_v1 (change_id, triage_class, summary_kind);

CREATE INDEX IF NOT EXISTS openspec_task_validation_receipt_sha256_idx
  ON public.openspec_task_validation_receipt_v1 (receipt_sha256);
