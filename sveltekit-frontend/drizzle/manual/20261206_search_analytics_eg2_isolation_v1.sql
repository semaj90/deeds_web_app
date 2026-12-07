-- Additive representation identity columns for search analytics.
-- Existing rows remain NULL/unqualified; do not infer or backfill their representation.
-- PRE-IMAGE: inspect information_schema.columns and pg_indexes for these three
-- tables. Confirm whether the columns/index names already exist and compare each
-- index definition; IF NOT EXISTS alone does not repair a same-name wrong index.
-- Apply only after reviewing that output and a disposable PostgreSQL 18 rehearsal.

ALTER TABLE public.chunk_hit_log
  ADD COLUMN IF NOT EXISTS representation_id text,
  ADD COLUMN IF NOT EXISTS model_revision text;

CREATE INDEX IF NOT EXISTS chunk_hit_representation_idx
  ON public.chunk_hit_log (representation_id, model_revision, hit_at);

ALTER TABLE public.rag_query_log
  ADD COLUMN IF NOT EXISTS representation_id text,
  ADD COLUMN IF NOT EXISTS model_revision text;

CREATE INDEX IF NOT EXISTS rag_query_log_rep_created_idx
  ON public.rag_query_log (representation_id, model_revision, created_at);

ALTER TABLE public.qlora_examples
  ADD COLUMN IF NOT EXISTS representation_id text,
  ADD COLUMN IF NOT EXISTS model_revision text;

CREATE INDEX IF NOT EXISTS qlora_examples_rep_created_idx
  ON public.qlora_examples (representation_id, model_revision, created_at);

-- POST-CHECK: verify both nullable columns on all three tables, preserve NULLs
-- for historical rows, and verify index key order from pg_indexes/pg_index.
-- The rehearsal must end with ROLLBACK; this file does not authorize live apply.
