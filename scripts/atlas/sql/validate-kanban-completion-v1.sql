-- Read-only board validation. Nothing is written; the transaction is rolled back.
--   docker exec -i legal-ai-postgres psql -X -U legal_admin -d legal_ai_db < scripts/atlas/sql/validate-kanban-completion-v1.sql
-- ON_ERROR_ROLLBACK gives each statement its own savepoint, so one failing check
-- reports its error and the others still run. Do not add ON_ERROR_STOP.
\set ON_ERROR_ROLLBACK on
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '30s';
SET LOCAL lock_timeout = '2s';

\echo '== totals by status and lane'
SELECT status, lane, count(*) AS tasks FROM public.kanban_tasks GROUP BY 1, 2 ORDER BY 1, 2;

\echo '== row checks (0 is clean, except missing_source_revision which is informational)'
SELECT
  count(*) FILTER (WHERE status = 'completed' AND completed_at IS NULL) AS completed_without_timestamp,
  count(*) FILTER (WHERE status = 'pending' AND completed_at IS NOT NULL) AS pending_with_timestamp,
  count(*) FILTER (WHERE source_revision IS NULL OR btrim(source_revision) = '') AS missing_source_revision
FROM public.kanban_tasks;

\echo '== duplicate idempotency keys'
SELECT count(*) AS duplicated_keys FROM (
  SELECT idempotency_key FROM public.kanban_tasks
  WHERE idempotency_key IS NOT NULL GROUP BY 1 HAVING count(*) > 1) d;

\echo '== orphan events and tickets without a creation event'
SELECT
  (SELECT count(*) FROM public.kanban_task_events e
    WHERE NOT EXISTS (SELECT 1 FROM public.kanban_tasks t WHERE t.task_id = e.task_id)) AS orphan_events,
  (SELECT count(*) FROM public.kanban_tasks t
    WHERE NOT EXISTS (SELECT 1 FROM public.kanban_task_events e
      WHERE e.task_id = t.task_id AND e.event_type = 'ticket_created')) AS tickets_without_creation_event;

\echo '== dependencies (KBSYNC-01)'
SELECT
  count(*) AS edges,
  count(*) FILTER (WHERE p.task_id IS NULL) AS missing_parent,
  count(*) FILTER (WHERE c.task_id IS NULL) AS missing_child,
  count(*) FILTER (WHERE c.status = 'completed' AND p.status <> 'completed') AS child_done_before_parent
FROM public.kanban_task_dependencies d
LEFT JOIN public.kanban_tasks p ON p.task_id = d.parent_task_id
LEFT JOIN public.kanban_tasks c ON c.task_id = d.child_task_id;

\echo '== packets with empty source_ref (KBSYNC-02)'
SELECT count(*) AS packets, count(*) FILTER (WHERE source_ref IS NULL OR btrim(source_ref) = '') AS empty_source_ref
FROM public.atlas_packets;

\echo '== validation receipts'
SELECT result, count(*) AS receipts FROM public.openspec_task_validation_receipt_v1 GROUP BY 1 ORDER BY 1;

ROLLBACK;
