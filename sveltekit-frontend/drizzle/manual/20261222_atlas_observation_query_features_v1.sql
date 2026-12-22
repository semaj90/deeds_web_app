-- PROPOSAL ONLY. Existing static observations remain valid.
BEGIN;
ALTER TABLE public.atlas_observation_feature_rows
  ADD COLUMN query_sha256 text, ADD COLUMN query_vector_sha256 text,
  ADD COLUMN feature_abi_revision text, ADD COLUMN feature_mask_u16 integer,
  ADD COLUMN ordinal_epoch text, ADD COLUMN ordinal_map_sha256 text,
  ADD COLUMN feature_values jsonb, ADD COLUMN feature_provenance jsonb,
  ADD CONSTRAINT atlas_observation_query_features_v1_check CHECK (
    (query_sha256 IS NULL AND query_vector_sha256 IS NULL AND feature_abi_revision IS NULL
      AND feature_mask_u16 IS NULL AND ordinal_epoch IS NULL AND ordinal_map_sha256 IS NULL
      AND feature_values IS NULL AND feature_provenance IS NULL)
    OR (query_sha256 IS NOT NULL AND query_sha256 ~ '^sha256:[a-f0-9]{64}$'
      AND (query_vector_sha256 IS NULL OR query_vector_sha256 ~ '^sha256:[a-f0-9]{64}$')
      AND feature_abi_revision IS NOT NULL AND feature_abi_revision = 'atlas-rank-features-v1'
      AND feature_mask_u16 IS NOT NULL AND feature_mask_u16 BETWEEN 0 AND 8191
      AND ((feature_mask_u16 & 15) = 0 OR query_vector_sha256 IS NOT NULL)
      AND ordinal_epoch IS NOT NULL AND ordinal_map_sha256 IS NOT NULL AND ordinal_map_sha256 ~ '^sha256:[a-f0-9]{64}$'
      AND source_revision IS NOT NULL AND workspace_revision IS NOT NULL AND representation_revision IS NOT NULL
      AND feature_values IS NOT NULL AND jsonb_typeof(feature_values) = 'array' AND jsonb_array_length(feature_values) = 13
      AND jsonb_typeof(feature_values -> 0) = CASE WHEN (feature_mask_u16 & 1) <> 0 THEN 'number' ELSE 'null' END
      AND jsonb_typeof(feature_values -> 1) = CASE WHEN (feature_mask_u16 & 2) <> 0 THEN 'number' ELSE 'null' END
      AND jsonb_typeof(feature_values -> 2) = CASE WHEN (feature_mask_u16 & 4) <> 0 THEN 'number' ELSE 'null' END
      AND jsonb_typeof(feature_values -> 3) = CASE WHEN (feature_mask_u16 & 8) <> 0 THEN 'number' ELSE 'null' END
      AND jsonb_typeof(feature_values -> 4) = CASE WHEN (feature_mask_u16 & 16) <> 0 THEN 'number' ELSE 'null' END
      AND jsonb_typeof(feature_values -> 5) = CASE WHEN (feature_mask_u16 & 32) <> 0 THEN 'number' ELSE 'null' END
      AND jsonb_typeof(feature_values -> 6) = CASE WHEN (feature_mask_u16 & 64) <> 0 THEN 'number' ELSE 'null' END
      AND jsonb_typeof(feature_values -> 7) = CASE WHEN (feature_mask_u16 & 128) <> 0 THEN 'number' ELSE 'null' END
      AND jsonb_typeof(feature_values -> 8) = CASE WHEN (feature_mask_u16 & 256) <> 0 THEN 'number' ELSE 'null' END
      AND jsonb_typeof(feature_values -> 9) = CASE WHEN (feature_mask_u16 & 512) <> 0 THEN 'number' ELSE 'null' END
      AND jsonb_typeof(feature_values -> 10) = CASE WHEN (feature_mask_u16 & 1024) <> 0 THEN 'number' ELSE 'null' END
      AND jsonb_typeof(feature_values -> 11) = CASE WHEN (feature_mask_u16 & 2048) <> 0 THEN 'number' ELSE 'null' END
      AND jsonb_typeof(feature_values -> 12) = CASE WHEN (feature_mask_u16 & 4096) <> 0 THEN 'number' ELSE 'null' END
      AND feature_provenance IS NOT NULL AND jsonb_typeof(feature_provenance) = 'object')
  );
-- Defer query-specific indexes until representative query plans and
-- selectivity can be measured after separately authorized schema validation.
COMMIT;
