-- Review only. Refuse rollback once either field contains recorded row identity.
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '15s';

-- Hold the same lock as ALTER TABLE across the check to prevent a concurrent write.
LOCK TABLE public.atlas_observation_feature_rows IN ACCESS EXCLUSIVE MODE;
DO $rollback$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.atlas_observation_feature_rows
    WHERE row_ordinal IS NOT NULL OR row_identity_checksum IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'ORF_ROW_IDENTITY_PRESENT_ROLLBACK_REFUSED';
  END IF;
END;
$rollback$;

ALTER TABLE public.atlas_observation_feature_rows
  DROP COLUMN row_identity_checksum,
  DROP COLUMN row_ordinal;

COMMIT;
