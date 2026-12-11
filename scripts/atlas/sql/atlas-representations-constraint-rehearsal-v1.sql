-- EG2 revalidation action 3: prove atlas_representations constraints and the immutability trigger.
-- Rehearsal only: everything runs inside one transaction that ends in ROLLBACK. Each case runs in a DO block whose
-- EXCEPTION handler is a subtransaction, so a rejected statement leaves nothing behind even before the ROLLBACK.
-- Run: docker exec -i legal-ai-postgres psql -U legal_admin -d legal_ai_db -v ON_ERROR_STOP=1 < this-file
-- Output: one NOTICE line per case, "PASS <case>" or "FAIL <case>"; a FAIL raises at the end.
BEGIN;
SELECT count(*) AS rows_before FROM atlas_representations \gset
CREATE TEMP TABLE _rehearsal_results (case_id text, ok boolean) ON COMMIT DROP;

CREATE TEMP TABLE _base ON COMMIT DROP AS SELECT * FROM atlas_representations WHERE representation_id = 'semantic_768';
UPDATE _base SET representation_id = '__rehearsal_parent', verification_status = 'PRODUCTION_VERIFIED', supersedes_representation_id = NULL;
INSERT INTO atlas_representations SELECT * FROM _base;

CREATE OR REPLACE FUNCTION pg_temp.expect_error(case_id text, stmt text, expected_state text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE stmt;
    INSERT INTO _rehearsal_results VALUES (case_id, false);
    RAISE NOTICE 'FAIL % (statement succeeded)', case_id;
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO _rehearsal_results VALUES (case_id, SQLSTATE = expected_state);
    RAISE NOTICE '% % (sqlstate %, expected %)', CASE WHEN SQLSTATE = expected_state THEN 'PASS' ELSE 'FAIL' END, case_id, SQLSTATE, expected_state;
  END;
END $$;

-- 23505 unique_violation, 23514 check_violation, 23503 foreign_key_violation, P0001 raise_exception
SELECT pg_temp.expect_error('duplicate_primary_key', $q$INSERT INTO atlas_representations SELECT * FROM _base$q$, '23505');
SELECT pg_temp.expect_error('self_superseding', $q$UPDATE atlas_representations SET supersedes_representation_id = representation_id WHERE representation_id = '__rehearsal_parent'$q$, '23514');
SELECT pg_temp.expect_error('output_gt_native', format($q$INSERT INTO atlas_representations SELECT %s FROM _base$q$,
  (SELECT string_agg(CASE column_name WHEN 'representation_id' THEN quote_literal('__rehearsal_bad_dims') WHEN 'output_dimensions' THEN 'native_dimensions + 1' WHEN 'verification_status' THEN quote_literal('UNVERIFIED') ELSE quote_ident(column_name) END, ', ' ORDER BY ordinal_position)
     FROM information_schema.columns WHERE table_name = 'atlas_representations' AND table_schema = 'public')), '23514');
SELECT pg_temp.expect_error('bad_lifecycle_enum', $q$UPDATE atlas_representations SET lifecycle_status = 'LIVE' WHERE representation_id = '__rehearsal_parent'$q$, '23514');
SELECT pg_temp.expect_error('bad_quantization_enum', $q$UPDATE atlas_representations SET quantization = 'q5_k' WHERE representation_id = '__rehearsal_parent'$q$, '23514');
SELECT pg_temp.expect_error('supersedes_missing_fk', $q$UPDATE atlas_representations SET supersedes_representation_id = '__no_such_representation' WHERE representation_id = '__rehearsal_parent'$q$, '23503');
SELECT pg_temp.expect_error('immutable_dims_when_production_verified', $q$UPDATE atlas_representations SET output_dimensions = 512 WHERE representation_id = '__rehearsal_parent'$q$, 'P0001');
SELECT pg_temp.expect_error('immutable_prompt_when_production_verified', $q$UPDATE atlas_representations SET prompt_template_revision = 'changed' WHERE representation_id = '__rehearsal_parent'$q$, 'P0001');
SELECT pg_temp.expect_error('restrict_delete_referenced_by_qdrant_mapping',
  format('DELETE FROM atlas_representations WHERE representation_id = %L', (SELECT representation_id FROM atlas_qdrant_collection_mappings LIMIT 1)), '23001'); -- 23001 restrict_violation (ON DELETE RESTRICT)

-- Allowed paths: a non-identity column may change on a PRODUCTION_VERIFIED row; deleting a superseded parent nulls the child link.
DO $$
BEGIN
  UPDATE atlas_representations SET notes = 'rehearsal note' WHERE representation_id = '__rehearsal_parent';
  INSERT INTO _rehearsal_results VALUES ('mutable_notes_allowed', true);
  RAISE NOTICE 'PASS mutable_notes_allowed';
EXCEPTION WHEN OTHERS THEN
  INSERT INTO _rehearsal_results VALUES ('mutable_notes_allowed', false);
  RAISE NOTICE 'FAIL mutable_notes_allowed (%)', SQLERRM;
END $$;

UPDATE _base SET representation_id = '__rehearsal_child', verification_status = 'UNVERIFIED', supersedes_representation_id = '__rehearsal_parent';
INSERT INTO atlas_representations SELECT * FROM _base;
UPDATE atlas_representations SET verification_status = 'UNVERIFIED' WHERE representation_id = '__rehearsal_parent';
DELETE FROM atlas_representations WHERE representation_id = '__rehearsal_parent';
INSERT INTO _rehearsal_results SELECT 'supersedes_set_null_on_delete', supersedes_representation_id IS NULL FROM atlas_representations WHERE representation_id = '__rehearsal_child';

SELECT case_id, ok FROM _rehearsal_results ORDER BY case_id;
SELECT count(*) FILTER (WHERE ok) AS passed, count(*) AS total FROM _rehearsal_results;
ROLLBACK;

SELECT count(*) AS rows_after, :rows_before AS rows_before, count(*) = :rows_before AS unchanged FROM atlas_representations;
