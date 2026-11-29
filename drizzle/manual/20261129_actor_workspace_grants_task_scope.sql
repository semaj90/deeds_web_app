-- Additive task_id and operation_scope columns for public.atlas_actor_workspace_source_grants_v1
-- Required by loadActiveActorWorkspaceGrantV1 (scripts/atlas/lib/eg2-write-authority-guard-v1.mjs).

BEGIN;

ALTER TABLE public.atlas_actor_workspace_source_grants_v1
  ADD COLUMN IF NOT EXISTS task_id text,
  ADD COLUMN IF NOT EXISTS operation_scope text;

COMMIT;
