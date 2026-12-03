-- Operator-gated DDL migration (DO NOT apply without explicit approval):
-- 1. Widens atlas_actor_workspace_source_grants_task_scope_pair_v1 to allow ATLAS_TASK_EVIDENCE_READ
--    alongside EG2_CANONICAL_EMBEDDING_WRITE.
-- 2. Scopes atlas_actor_workspace_source_grants_v1_live_scope_uq by COALESCE(operation_scope, '') and
--    COALESCE(task_id, '') so an actor can hold a general grant and a task-scoped grant concurrently
--    on the same workspace revision without weakening cross-scope isolation.

BEGIN;

ALTER TABLE public.atlas_actor_workspace_source_grants_v1
  DROP CONSTRAINT IF EXISTS atlas_actor_workspace_source_grants_task_scope_pair_v1;

ALTER TABLE public.atlas_actor_workspace_source_grants_v1
  ADD CONSTRAINT atlas_actor_workspace_source_grants_task_scope_pair_v1
  CHECK (
    (task_id IS NULL AND operation_scope IS NULL)
    OR (
      task_id IS NOT NULL
      AND operation_scope IS NOT NULL
      AND btrim(task_id) <> ''::text
      AND operation_scope IN ('EG2_CANONICAL_EMBEDDING_WRITE'::text, 'ATLAS_TASK_EVIDENCE_READ'::text)
    )
  );

DROP INDEX IF EXISTS public.atlas_actor_workspace_source_grants_v1_live_scope_uq;

CREATE UNIQUE INDEX atlas_actor_workspace_source_grants_v1_live_scope_uq
  ON public.atlas_actor_workspace_source_grants_v1
  USING btree (
    actor_id,
    workspace_id,
    repository_id,
    workspace_revision,
    COALESCE(operation_scope, ''::text),
    COALESCE(task_id, ''::text)
  )
  WHERE (status = 'GRANTED'::text AND revoked_at IS NULL);

COMMIT;
