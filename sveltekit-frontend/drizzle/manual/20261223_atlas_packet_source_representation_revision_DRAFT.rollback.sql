-- PROPOSAL ONLY. Requires approval and deployment rollback first.
-- Refuse to discard any populated digest values.
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '15s';
LOCK TABLE public.atlas_packets IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.atlas_packets WHERE source_representation_revision IS NOT NULL LIMIT 1) THEN
    RAISE EXCEPTION 'ROLLBACK_REFUSED_SOURCE_REPRESENTATION_REVISIONS_PRESENT';
  END IF;
END $$;
ALTER TABLE public.atlas_packets
  DROP CONSTRAINT atlas_packets_source_representation_revision_v1_check,
  DROP COLUMN source_representation_revision;
COMMIT;
