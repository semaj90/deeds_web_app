-- Reopens the TILE-04 ticket closed by the 2026-12-23 checkbox sync; its note says to leave it open.
-- Pass -v tid=<ticket id>. Run with -v finish=ROLLBACK to rehearse, -v finish=COMMIT to apply. Updates only the exact closed pre-image.
\set ON_ERROR_STOP on
BEGIN;
SELECT 'before' AS at, status, lane, count(*) OVER () AS rows FROM kanban_tasks WHERE task_id = :'tid';
WITH u AS (
  UPDATE kanban_tasks SET status = 'pending', lane = 'todo', updated_at = now()
   WHERE task_id = :'tid' AND status = 'completed' AND lane = 'done' AND updated_at = :'applied'
  RETURNING task_id)
INSERT INTO kanban_task_events (task_id, event_type, payload, created_at)
SELECT task_id, 'source_checkbox_reopened', jsonb_build_object(
  'logicalTaskKey', 'parent-atlas-ml-graph-retrieval-convergence:TILE-04', 'from', 'completed/done', 'verified', false,
  'reason', 'Task note says scalar-versus-AVX2 is unproven and to leave it open'), now() FROM u;
SELECT 'after' AS at, status, lane FROM kanban_tasks WHERE task_id = :'tid';
SELECT status, count(*) FROM kanban_tasks GROUP BY 1 ORDER BY 1;
:finish;
SELECT 'stored' AS at, status, lane, (SELECT count(*) FROM kanban_task_events WHERE event_type = 'source_checkbox_reopened') AS reopen_events FROM kanban_tasks WHERE task_id = :'tid';
