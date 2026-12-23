-- ACEPKT-04: tuple containment lookup on stored task context packets.
-- Pre-image: ace_context_packets has no index on tuples (task_id, keywords and fields are already indexed).
-- Measured 2026-12-23 on a temporary copy with 7,124 synthetic rows: 13.6 ms seq scan -> 0.2 ms, index 584 kB.
-- Serves: tuples @> '[{"object":"<path>"}]' (also subject / predicate containment).
-- Rollback: DROP INDEX IF EXISTS ace_context_packets_tuples_gin;
CREATE INDEX IF NOT EXISTS ace_context_packets_tuples_gin
  ON public.ace_context_packets USING gin (tuples jsonb_path_ops);

-- Post-check: fail unless the index exists and is valid.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_index i WHERE i.indexrelid = to_regclass('public.ace_context_packets_tuples_gin') AND i.indisvalid) THEN
    RAISE EXCEPTION 'ACE_TUPLES_GIN_MISSING';
  END IF;
END $$;
