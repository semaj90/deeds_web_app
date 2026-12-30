-- Additive, drift-proof identity columns for public.openspec_task_validation_receipt_v1.
-- Manual migration: rehearse inside BEGIN; ... ROLLBACK; first. Never alters existing rows,
-- primary key (task_hash, receipt_sha256), or canonical_authority = false CHECK constraint.
-- Note: nullable until backfilled from source_ref + receipt_path and verified on readback.

ALTER TABLE public.openspec_task_validation_receipt_v1
  ADD COLUMN IF NOT EXISTS change_id text,
  ADD COLUMN IF NOT EXISTS declared_id text;

-- Enforce empty-string hygiene without rejecting legacy NULL rows.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'openspec_task_validation_receipt_v1_change_id_nonempty'
  ) THEN
    ALTER TABLE public.openspec_task_validation_receipt_v1
      ADD CONSTRAINT openspec_task_validation_receipt_v1_change_id_nonempty
      CHECK (change_id IS NULL OR btrim(change_id) <> '');
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'openspec_task_validation_receipt_v1_declared_id_nonempty'
  ) THEN
    ALTER TABLE public.openspec_task_validation_receipt_v1
      ADD CONSTRAINT openspec_task_validation_receipt_v1_declared_id_nonempty
      CHECK (declared_id IS NULL OR btrim(declared_id) <> '');
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_openspec_task_validation_receipt_change_declared
  ON public.openspec_task_validation_receipt_v1 (change_id, declared_id)
  WHERE change_id IS NOT NULL AND declared_id IS NOT NULL;

COMMENT ON COLUMN public.openspec_task_validation_receipt_v1.change_id IS
  'Stable OpenSpec change directory slug (e.g. parent-atlas-ml-graph-retrieval-convergence), immune to tasks.md #Lline shifts.';
COMMENT ON COLUMN public.openspec_task_validation_receipt_v1.declared_id IS
  'Declared task ID token parsed from tasks.md or receipt basename, paired with change_id for drift-proof reconciliation.';
