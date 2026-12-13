-- feature_label_candidate_evidence_v1 constraint tightening (APPLIED to legal_ai_db; readback 2026-12-12)
-- Readback: pg_constraint shows null_reason_match, null_reason_keys; identity_key includes source_revision.
-- Zod parity: node --test scripts/atlas/lib/feature-label-evidence-row-v1.test.mjs -> 6/6 pass.
-- Pre-image: table exists with 0 rows (verify: SELECT count(*) FROM feature_label_candidate_evidence_v1;
--   and \d to confirm constraint feature_label_candidate_evidence_v1_identity_key has 5 columns, no source_revision).
-- Purpose: make SQL enforce what the Zod owner enforces (scripts/atlas/lib/feature-label-evidence-row-v1.mjs):
--   1. a feature is NULL exactly when null_reasons has a key for it (measured zero stays measured);
--   2. null_reasons keys are only the 16 feature names;
--   3. identity includes source_revision.
-- Not enforced here: the allowed VALUES of a null reason (FL_NULL_REASONS_V1 stays enforced in Zod only).
-- Rehearse (cannot autocommit; ends in ROLLBACK), from a file on a scratch DB:
--   psql -v ON_ERROR_STOP=1 -h 127.0.0.1 -p 5434 -U legal_admin -d <scratch_db> -f rehearse.sql
--   where rehearse.sql = BEGIN; \i <create table file>; \i this file; <post-checks>; ROLLBACK;
-- Apply only with explicit operator approval. Rollback of an applied run: drop the two new CHECKs, restore the old key.

ALTER TABLE feature_label_candidate_evidence_v1
  ADD CONSTRAINT feature_label_candidate_evidence_v1_null_reason_match CHECK (
        ((eg2_label_cosine        IS NULL) = (null_reasons ? 'eg2_label_cosine'))
    AND ((eg2_centroid_cosine     IS NULL) = (null_reasons ? 'eg2_centroid_cosine'))
    AND ((bm25_phrase             IS NULL) = (null_reasons ? 'bm25_phrase'))
    AND ((ast_symbol_support      IS NULL) = (null_reasons ? 'ast_symbol_support'))
    AND ((import_support          IS NULL) = (null_reasons ? 'import_support'))
    AND ((obo_concept_match       IS NULL) = (null_reasons ? 'obo_concept_match'))
    AND ((entity_overlap          IS NULL) = (null_reasons ? 'entity_overlap'))
    AND ((domain_probability      IS NULL) = (null_reasons ? 'domain_probability'))
    AND ((pagerank_authority      IS NULL) = (null_reasons ? 'pagerank_authority'))
    AND ((ppr_proximity           IS NULL) = (null_reasons ? 'ppr_proximity'))
    AND ((kmeans_term_support     IS NULL) = (null_reasons ? 'kmeans_term_support'))
    AND ((community_fit           IS NULL) = (null_reasons ? 'community_fit'))
    AND ((taxonomy_specificity    IS NULL) = (null_reasons ? 'taxonomy_specificity'))
    AND ((path_role_support       IS NULL) = (null_reasons ? 'path_role_support'))
    AND ((cross_signal_agreement  IS NULL) = (null_reasons ? 'cross_signal_agreement'))
    AND ((reviewed_prior          IS NULL) = (null_reasons ? 'reviewed_prior'))
  ),
  ADD CONSTRAINT feature_label_candidate_evidence_v1_null_reason_keys CHECK (
    null_reasons - ARRAY['eg2_label_cosine','eg2_centroid_cosine','bm25_phrase','ast_symbol_support',
      'import_support','obo_concept_match','entity_overlap','domain_probability','pagerank_authority',
      'ppr_proximity','kmeans_term_support','community_fit','taxonomy_specificity','path_role_support',
      'cross_signal_agreement','reviewed_prior'] = '{}'::jsonb
  );

ALTER TABLE feature_label_candidate_evidence_v1
  DROP CONSTRAINT feature_label_candidate_evidence_v1_identity_key,
  ADD CONSTRAINT feature_label_candidate_evidence_v1_identity_key
    UNIQUE (packet_key, source_ref, source_revision, candidate_method, candidate_label, feature_revision);

-- Post-checks (inside the rehearsal, each in its own SAVEPOINT; every one must behave as stated):
--   INSERT with bm25_phrase = 0 and null_reasons '{}' for the other 15 features   -> FAILS (nulls without reasons)
--   INSERT with all 16 features NULL and a reason for each                         -> succeeds, signal_mask = 0
--   INSERT with bm25_phrase = 0.5 and null_reasons containing 'bm25_phrase'        -> FAILS (measured value with reason)
--   INSERT with null_reasons containing key 'not_a_feature'                        -> FAILS
--   same identity, two different source_revision values                            -> both succeed
