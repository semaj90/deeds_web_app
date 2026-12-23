-- kanban_tasks.params: task parameters declared as `p.name=value` in a task's `wfu:` comment.
-- tasks.md stays the source; the column is a copy for packet and prompt building.
-- Pre-image: kanban_tasks has no `params` column. Additive: no existing row value changes.
-- Undo: ALTER TABLE kanban_tasks DROP COLUMN params;
-- No BEGIN/COMMIT here: the caller owns the transaction.
SET LOCAL lock_timeout = '5s';

ALTER TABLE kanban_tasks
  ADD COLUMN params jsonb NOT NULL DEFAULT '{}'::jsonb
  CONSTRAINT kanban_tasks_params_object CHECK (jsonb_typeof(params) = 'object');
