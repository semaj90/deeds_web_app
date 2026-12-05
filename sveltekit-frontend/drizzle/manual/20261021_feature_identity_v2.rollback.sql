-- ROLLBACK for 20261021_feature_identity_v2.sql — DRAFT, NOT EXECUTED.
-- Refuses to drop any table that still has rows. Drop atlas_feature_labels first (it references the concepts).
BEGIN;
DO $$
DECLARE n bigint; t text; target_schema text := current_schema();
BEGIN
  FOREACH t IN ARRAY ARRAY['atlas_feature_labels','atlas_feature_concept_crosswalk','atlas_feature_source_identities','atlas_feature_concepts'] LOOP
    IF to_regclass(format('%I.%I', target_schema, t)) IS NOT NULL THEN
      EXECUTE format('SELECT count(*) FROM %I.%I', target_schema, t) INTO n;
      IF n > 0 THEN RAISE EXCEPTION 'ROLLBACK_REFUSED: % has % rows', t, n; END IF;
    END IF;
  END LOOP;
  EXECUTE format('DROP VIEW IF EXISTS %I.atlas_feature_labels_current', target_schema);
  EXECUTE format('DROP VIEW IF EXISTS %I.atlas_feature_concept_crosswalk_current', target_schema);
  EXECUTE format('DROP TABLE IF EXISTS %I.atlas_feature_labels', target_schema);
  EXECUTE format('DROP TABLE IF EXISTS %I.atlas_feature_concept_crosswalk', target_schema);
  EXECUTE format('DROP TABLE IF EXISTS %I.atlas_feature_source_identities', target_schema);
  EXECUTE format('DROP TABLE IF EXISTS %I.atlas_feature_concepts', target_schema);
  EXECUTE format('DROP FUNCTION IF EXISTS %I.atlas_feature_identity_v2_guard_immutable_keys()', target_schema);
  EXECUTE format('DROP FUNCTION IF EXISTS %I.atlas_feature_identity_v2_touch_updated_at()', target_schema);
END
$$;
COMMIT;
