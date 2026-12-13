-- feature_label_candidate_evidence_v1 (APPLIED to legal_ai_db; later tightened by 20261212b)
-- Pre-image: table does not exist (verify with \dt before use). Additive; no existing table touched.
-- Requires PostgreSQL 18 (virtual generated column). Apply only with explicit operator approval.
-- Rehearsal (cannot autocommit; ends in ROLLBACK), run from a file, not interactively:
--   psql -v ON_ERROR_STOP=1 -h 127.0.0.1 -p 5434 -U legal_admin -d <scratch_db> -f rehearse.sql
--   where rehearse.sql = BEGIN; \i this file; <post-checks>; ROLLBACK;
-- Zod owner: scripts/atlas/lib/feature-label-evidence-row-v1.mjs (ABI atlas.feature-label-evidence.v1).
-- Identity is packet_key + source_ref + source_revision; never feature_id alone.

CREATE TABLE IF NOT EXISTS feature_label_candidate_evidence_v1 (
  id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  abi                     text NOT NULL DEFAULT 'atlas.feature-label-evidence.v1'
                          CHECK (abi = 'atlas.feature-label-evidence.v1'),
  packet_key              text NOT NULL CHECK (btrim(packet_key) <> ''),
  source_ref              text NOT NULL CHECK (btrim(source_ref) <> ''),
  source_revision         text NOT NULL CHECK (source_revision ~ '^sha256:[0-9a-f]{64}$'),
  feature_revision        text NOT NULL CHECK (btrim(feature_revision) <> ''),
  candidate_label         text NOT NULL CHECK (btrim(candidate_label) <> '' AND length(candidate_label) <= 256),
  candidate_method        text NOT NULL CHECK (candidate_method IN
    ('BM25_PHRASE','EG2_LABEL','CENTROID_TERM','AST_SYMBOL','IMPORT','OBO_CONCEPT',
     'ENTITY','DOMAIN','GRAPH_NEIGHBOR','LABEL_PROPAGATION')),
  eg2_label_cosine        real CHECK (eg2_label_cosine BETWEEN 0 AND 1),
  eg2_centroid_cosine     real CHECK (eg2_centroid_cosine BETWEEN 0 AND 1),
  bm25_phrase             real CHECK (bm25_phrase BETWEEN 0 AND 1),
  ast_symbol_support      real CHECK (ast_symbol_support BETWEEN 0 AND 1),
  import_support          real CHECK (import_support BETWEEN 0 AND 1),
  obo_concept_match       real CHECK (obo_concept_match BETWEEN 0 AND 1),
  entity_overlap          real CHECK (entity_overlap BETWEEN 0 AND 1),
  domain_probability      real CHECK (domain_probability BETWEEN 0 AND 1),
  pagerank_authority      real CHECK (pagerank_authority BETWEEN 0 AND 1),
  ppr_proximity           real CHECK (ppr_proximity BETWEEN 0 AND 1),
  kmeans_term_support     real CHECK (kmeans_term_support BETWEEN 0 AND 1),
  community_fit           real CHECK (community_fit BETWEEN 0 AND 1),
  taxonomy_specificity    real CHECK (taxonomy_specificity BETWEEN 0 AND 1),
  path_role_support       real CHECK (path_role_support BETWEEN 0 AND 1),
  cross_signal_agreement  real CHECK (cross_signal_agreement BETWEEN 0 AND 1),
  reviewed_prior          real CHECK (reviewed_prior BETWEEN 0 AND 1),
  -- Bit i set when feature i (order above) is measured. Virtual: cannot disagree with the values.
  signal_mask             integer GENERATED ALWAYS AS (
      (eg2_label_cosine       IS NOT NULL)::int       | ((eg2_centroid_cosine   IS NOT NULL)::int << 1)
    | ((bm25_phrase           IS NOT NULL)::int << 2) | ((ast_symbol_support    IS NOT NULL)::int << 3)
    | ((import_support        IS NOT NULL)::int << 4) | ((obo_concept_match     IS NOT NULL)::int << 5)
    | ((entity_overlap        IS NOT NULL)::int << 6) | ((domain_probability    IS NOT NULL)::int << 7)
    | ((pagerank_authority    IS NOT NULL)::int << 8) | ((ppr_proximity         IS NOT NULL)::int << 9)
    | ((kmeans_term_support   IS NOT NULL)::int << 10)| ((community_fit         IS NOT NULL)::int << 11)
    | ((taxonomy_specificity  IS NOT NULL)::int << 12)| ((path_role_support     IS NOT NULL)::int << 13)
    | ((cross_signal_agreement IS NOT NULL)::int << 14)| ((reviewed_prior       IS NOT NULL)::int << 15)
  ) VIRTUAL,
  null_reasons            jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(null_reasons) = 'object'),
  canonical               boolean NOT NULL DEFAULT false CHECK (canonical = false),
  created_at              timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT feature_label_candidate_evidence_v1_identity_key
    UNIQUE (packet_key, source_ref, candidate_method, candidate_label, feature_revision)
);

CREATE INDEX IF NOT EXISTS feature_label_candidate_evidence_v1_packet_idx
  ON feature_label_candidate_evidence_v1 (packet_key, source_ref, feature_revision);
CREATE INDEX IF NOT EXISTS feature_label_candidate_evidence_v1_rev_idx
  ON feature_label_candidate_evidence_v1 (source_revision);

-- Post-checks (run inside the rehearsal before ROLLBACK):
--   SELECT signal_mask FROM feature_label_candidate_evidence_v1 LIMIT 0;            -- column exists
--   INSERT with only bm25_phrase = 0 must give signal_mask = 4 (zero is measured), then ROLLBACK.
--   INSERT with source_revision = 'bad' must fail the CHECK.
