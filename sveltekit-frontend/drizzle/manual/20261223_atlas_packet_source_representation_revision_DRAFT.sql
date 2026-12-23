-- PROPOSAL ONLY. Requires operator approval and a schema preflight.
-- Preserve the legacy integer representation_revision. No historical backfill.
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '15s';
ALTER TABLE public.atlas_packets
  ADD COLUMN source_representation_revision text,
  ADD CONSTRAINT atlas_packets_source_representation_revision_v1_check
    CHECK (source_representation_revision IS NULL OR
      (source_representation_id IS NOT NULL AND btrim(source_representation_id) <> '' AND
       source_representation_revision ~ '^sha256:[0-9a-f]{64}$')) NOT VALID;
COMMIT;
-- Validate separately after assessing lock and scan impact.
-- ALTER TABLE public.atlas_packets VALIDATE CONSTRAINT atlas_packets_source_representation_revision_v1_check;
