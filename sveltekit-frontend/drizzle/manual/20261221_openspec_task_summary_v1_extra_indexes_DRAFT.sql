-- DRAFT ONLY (NOT APPLIED): Optional secondary indexes for public.openspec_task_summary_v1.
-- Rehearsed in BEGIN ... ROLLBACK only; do NOT apply without explicit operator approval.
CREATE INDEX IF NOT EXISTS idx_openspec_task_summary_v1_keywords_gin
  ON public.openspec_task_summary_v1 USING gin (keywords jsonb_path_ops);

CREATE INDEX IF NOT EXISTS idx_openspec_task_summary_v1_triage_risk
  ON public.openspec_task_summary_v1 USING btree (triage_class, risk_tier);

-- Optional replacement if SOM lookups always filter both coordinates (current live index checks som_x IS NOT NULL only):
-- DROP INDEX IF EXISTS public.idx_openspec_task_summary_v1_som;
-- CREATE INDEX idx_openspec_task_summary_v1_som
--   ON public.openspec_task_summary_v1 USING btree (som_x, som_y)
--   WHERE (som_x IS NOT NULL AND som_y IS NOT NULL);
