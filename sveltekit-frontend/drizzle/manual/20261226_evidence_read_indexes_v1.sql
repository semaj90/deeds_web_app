-- Evidence read-path partial multi-column indexes v1 (PROPOSAL, not applied live).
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
