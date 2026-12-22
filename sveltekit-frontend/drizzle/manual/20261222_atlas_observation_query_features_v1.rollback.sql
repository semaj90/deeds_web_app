-- PROPOSAL ONLY. Export and verify admitted query observations before rollback.
BEGIN;
-- Refuse to discard query observations. Export and independently verify them first.
DO $rollback$
BEGIN
  IF EXISTS (SELECT 1 FROM public.atlas_observation_feature_rows
             WHERE query_sha256 IS NOT NULL OR feature_values IS NOT NULL
                OR feature_provenance IS NOT NULL OR feature_mask_u16 IS NOT NULL
                OR feature_abi_revision IS NOT NULL OR query_vector_sha256 IS NOT NULL
                OR ordinal_epoch IS NOT NULL OR ordinal_map_sha256 IS NOT NULL) THEN
    RAISE EXCEPTION 'QUERY_FEATURE_ROWS_PRESENT_ROLLBACK_REFUSED';
  END IF;
END
$rollback$;
ALTER TABLE public.atlas_observation_feature_rows
  DROP CONSTRAINT atlas_observation_query_features_v1_check,
  DROP COLUMN feature_provenance, DROP COLUMN feature_values, DROP COLUMN ordinal_map_sha256,
  DROP COLUMN ordinal_epoch, DROP COLUMN feature_mask_u16, DROP COLUMN feature_abi_revision,
  DROP COLUMN query_vector_sha256, DROP COLUMN query_sha256;
COMMIT;
