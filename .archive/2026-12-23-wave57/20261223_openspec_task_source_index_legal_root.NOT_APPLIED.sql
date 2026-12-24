-- Accept legal/openspec task locators in openspec_task_source_index_v1.
-- DRAFT: not applied. Rehearse with ROLLBACK first; apply only with approval.
--
-- Pre-image (live, read 2026-12-23):
--   CHECK (source_ref ~ '^(openspec|sveltekit-frontend/openspec)/changes/.+/tasks\.md#L[1-9][0-9]*$')
-- Reason: the 2026-12-23 census has 555 of 7,679 open tasks under legal/openspec/.
-- The new pattern only widens the old one, so existing rows stay valid.
--
-- Run with: psql -v ON_ERROR_STOP=1 --single-transaction

ALTER TABLE public.openspec_task_source_index_v1
  DROP CONSTRAINT openspec_task_source_index_v1_source_ref_check;

ALTER TABLE public.openspec_task_source_index_v1
  ADD CONSTRAINT openspec_task_source_index_v1_source_ref_check
  CHECK (source_ref ~ '^(openspec|sveltekit-frontend/openspec|legal/openspec)/changes/.+/tasks\.md#L[1-9][0-9]*$');

-- Post-check: the constraint definition must name legal/openspec.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.openspec_task_source_index_v1'::regclass
      AND conname = 'openspec_task_source_index_v1_source_ref_check'
      AND pg_get_constraintdef(oid) LIKE '%legal/openspec%'
  ) THEN
    RAISE EXCEPTION 'source_ref constraint was not widened';
  END IF;
END $$;
