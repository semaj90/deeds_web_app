-- ace_context_packets: task-bound packets with key-value fields, keywords and tuples.
-- Pre-image: 0 rows; columns id, session_id, query, context_hash, context_json, token_count, model, created_at.
-- Additive: task_id stays NULL for existing writers, so their inserts are unchanged.
-- Undo: ALTER TABLE ace_context_packets DROP COLUMN task_id, DROP COLUMN task_revision, DROP COLUMN fields,
--       DROP COLUMN keywords, DROP COLUMN tuples;  (their indexes drop with them)
-- No BEGIN/COMMIT here: the caller owns the transaction.
SET LOCAL lock_timeout = '5s';

ALTER TABLE ace_context_packets
  ADD COLUMN task_id text,
  ADD COLUMN task_revision text,
  ADD COLUMN fields jsonb NOT NULL DEFAULT '{}'::jsonb
    CONSTRAINT ace_context_packets_fields_object CHECK (jsonb_typeof(fields) = 'object'),
  ADD COLUMN keywords text[] NOT NULL DEFAULT '{}',
  ADD COLUMN tuples jsonb NOT NULL DEFAULT '[]'::jsonb
    CONSTRAINT ace_context_packets_tuples_array CHECK (jsonb_typeof(tuples) = 'array');

-- Upsert target: one packet per task and content hash.
CREATE UNIQUE INDEX ace_context_packets_task_hash_uidx ON ace_context_packets (task_id, context_hash) WHERE task_id IS NOT NULL;
CREATE INDEX ace_context_packets_task_created_idx ON ace_context_packets (task_id, created_at DESC) WHERE task_id IS NOT NULL;
CREATE INDEX ace_context_packets_keywords_gin ON ace_context_packets USING gin (keywords);
CREATE INDEX ace_context_packets_fields_gin ON ace_context_packets USING gin (fields);
