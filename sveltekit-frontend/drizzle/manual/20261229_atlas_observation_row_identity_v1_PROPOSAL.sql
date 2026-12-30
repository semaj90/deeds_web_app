-- Review only. Depends on 20261222_atlas_observation_query_features_v1.sql.
-- Install only through the approved migration path, after a fresh catalog check.
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '15s';

ALTER TABLE public.atlas_observation_feature_rows
  ADD COLUMN row_ordinal bigint,
  ADD COLUMN row_identity_checksum text,
  ADD CONSTRAINT atlas_observation_feature_rows_row_ordinal_uint32
    CHECK (row_ordinal IS NULL OR row_ordinal BETWEEN 0 AND 4294967295),
  ADD CONSTRAINT atlas_observation_feature_rows_row_identity_checksum_len
    CHECK (row_identity_checksum IS NULL OR row_identity_checksum ~ '^[a-f0-9]{64}$');

COMMENT ON COLUMN public.atlas_observation_feature_rows.row_ordinal IS
  'Execution ordinal copied from the frozen candidate map; not canonical identity.';
COMMENT ON COLUMN public.atlas_observation_feature_rows.row_identity_checksum IS
  'Checksum supplied by the qualified feature row identity contract; legacy rows remain unqualified when NULL.';

COMMIT;
