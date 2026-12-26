-- Evidence read-path partial multi-column indexes v1 (LIVE in legal_ai_db, observed 2026-12-26).
--
-- Readback 2026-12-26 (read-only): both indexes exist, indisvalid = t, and pg_indexes.indexdef
-- matches the two statements below. Who applied them, when, and whether CONCURRENTLY was used
-- are unknown: no apply receipt was found.
--
-- Why: case evidence lists and ownership / "my evidence" queries currently have no
-- leading index on (case_id, created_at DESC) or (user_id, created_at DESC) for
-- non-deleted rows.
--
-- Plain CREATE INDEX (not CONCURRENTLY) so it can be rehearsed inside a rolled-back
-- transaction. On the live database run CONCURRENTLY outside a transaction after
-- explicit operator approval.
-- Idempotent: IF NOT EXISTS. No rows are modified.

CREATE INDEX IF NOT EXISTS evidence_case_created_active_idx
  ON public.evidence (case_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS evidence_user_created_active_idx
  ON public.evidence (user_id, created_at DESC)
  WHERE deleted_at IS NULL;
