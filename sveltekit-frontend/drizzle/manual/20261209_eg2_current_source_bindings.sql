-- EG2 current-snapshot source bindings (task 12.7.4)  -- DRAFT, NOT APPLIED
--
-- PRE-IMAGE (read-only, 2026-12-09):
--   atlas_workspace_source_bindings has bindings for workspace 5d9e6bc6... (committed receipt);
--   0 bindings for 12caff55... (current working-tree receipt). 149,581 non-empty chunks lack the
--   TRT-RTX vector: 47,306 exact-bound, 88,815 no source_revision, 11,253 revision w/o binding,
--   2,207 null source_ref. This file touches ONLY atlas_workspace_source_bindings.
--   codebase_chunk_index (48 indexes, 0.57% HOT) is NOT updated here.
--
-- PRODUCER FOUND (2026-12-09): scripts/atlas/apply-current-execution-workspace-bindings-v1.mjs already writes
--   these rows (repo:root Graphify membership -> bindings) with the formula
--   binding_checksum = sha256("deeds-web-app:<ws>:<relPath>:<srcRev>:<digest>:<byteLen>:<producerRevision>")
--   and producer_revision "graphify-execution-membership-v2:<executionId>". It needs a COMPLETED Graphify execution whose
--   workspace_revision equals the admitted receipt, and an admission receipt with authority=true plus canonical-write scope.
--   It overwrites docs/reports/current-execution-workspace-bindings-v1.json (archive first). As of 2026-12-09 no
--   graphify_executions row exists for 12caff55..., so this SQL file is the rehearsal/fallback shape; prefer the producer.
--
-- INPUT CONTRACT: rows come from the authoritative producer, computed
--   from current on-disk bytes. SQL cannot derive content_digest or binding_checksum; do not fabricate them.
--   Load the producer NDJSON into the temp table below with \copy before running.
--   Every canonical_source_ref must already exist in atlas_source_refs (FK); rows that do not are
--   reported by check 3 and are NOT inserted (no auto-creation of source refs).
--
-- RUN (rehearsal; ends in ROLLBACK, cannot commit):
--   psql -v ON_ERROR_STOP=1 -v ws="'sha256:<full admitted revision>'" -f this.sql
-- Applying for real needs explicit approval and a separate COMMIT variant; never edit the final ROLLBACK in place.

\set ON_ERROR_STOP on
BEGIN;
SET LOCAL statement_timeout = '170s';

CREATE TEMP TABLE stg_binding (
  repo_id text NOT NULL DEFAULT 'deeds-web-app',
  workspace_revision text NOT NULL,
  canonical_source_ref text NOT NULL,
  source_revision text NOT NULL,
  content_digest text NOT NULL,
  byte_length bigint NOT NULL,
  source_manifest_ordinal integer,
  git_blob_oid text,
  tracked_at_base_commit boolean,
  dirty_relative_to_base boolean,
  producer_revision text NOT NULL,
  binding_checksum text NOT NULL
) ON COMMIT DROP;

-- \copy stg_binding FROM '.tmp/review/eg2-run-20261209/current-bindings.csv' CSV HEADER

CREATE TEMP TABLE binding_run_config ON COMMIT DROP AS
SELECT :ws::text AS expected_workspace_revision;

CREATE TEMP TABLE binding_preimage ON COMMIT DROP AS
SELECT v.workspace_revision, count(b.canonical_source_ref)::bigint AS row_count
  FROM (VALUES (:ws), ('sha256:5d9e6bc6741e5ce2b4bd73f8487557e7e7a7a8fd9382f291fa1170240e57f7f3')) AS v(workspace_revision)
  LEFT JOIN atlas_workspace_source_bindings b ON b.workspace_revision=v.workspace_revision
 GROUP BY v.workspace_revision;

TABLE binding_preimage;

-- Check 1: staged rows are one workspace revision, and it is the pinned one.
SELECT CASE WHEN count(DISTINCT workspace_revision)=1 AND min(workspace_revision)=:ws
  THEN 'PASS' ELSE 'FAIL' END AS single_pinned_workspace, count(*) AS staged FROM stg_binding;

-- Check 2: shape invariants (source_revision == content_digest, 64-hex checksum, no dup refs).
SELECT count(*) FILTER (WHERE lower(regexp_replace(source_revision,'^sha256:','','i'))<>lower(regexp_replace(content_digest,'^sha256:','','i'))) AS rev_ne_digest,
       count(*) FILTER (WHERE binding_checksum !~ '^[a-f0-9]{64}$') AS bad_checksum,
       count(*)-count(DISTINCT canonical_source_ref) AS dup_refs FROM stg_binding;

-- Check 3: FK coverage.
SELECT count(*) AS staged_without_source_ref FROM stg_binding s
 WHERE NOT EXISTS (SELECT 1 FROM atlas_source_refs r WHERE r.repo_id=s.repo_id AND r.source_ref_key=s.canonical_source_ref);

-- Check 4: conflict with existing rows (same PK, different content) must be 0; never overwritten.
SELECT count(*) AS conflicting_existing FROM stg_binding s
 JOIN atlas_workspace_source_bindings b USING (repo_id, workspace_revision, canonical_source_ref)
 WHERE b.source_revision<>s.source_revision OR b.binding_checksum<>s.binding_checksum;

-- Fail closed before INSERT if a non-empty staged batch violates any invariant.
-- Empty staging is allowed only for the syntax/transaction rehearsal above.
DO $binding_guard$
DECLARE staged bigint; bad bigint;
BEGIN
  SELECT count(*) INTO staged FROM stg_binding;
  IF staged = 0 THEN
    RAISE NOTICE 'EMPTY_STAGING_REHEARSAL_ONLY';
    RETURN;
  END IF;
  IF (SELECT count(DISTINCT workspace_revision) FROM stg_binding) <> 1
     OR (SELECT min(workspace_revision) FROM stg_binding)
        <> (SELECT expected_workspace_revision FROM binding_run_config) THEN
    RAISE EXCEPTION 'STAGED_WORKSPACE_REVISION_MISMATCH';
  END IF;
  IF to_regprocedure('public.digest(bytea,text)') IS NULL THEN
    RAISE EXCEPTION 'PGCRYPTO_DIGEST_UNAVAILABLE_FOR_BINDING_CHECKSUM_VALIDATION';
  END IF;
  SELECT count(*) INTO bad FROM (
    SELECT canonical_source_ref
      FROM stg_binding
     GROUP BY canonical_source_ref HAVING count(*) <> 1
  ) duplicates;
  IF bad <> 0 THEN RAISE EXCEPTION 'DUPLICATE_SOURCE_REFS:%', bad; END IF;
  SELECT count(*) INTO bad FROM stg_binding
   WHERE repo_id <> 'deeds-web-app' OR byte_length <= 0
      OR lower(regexp_replace(source_revision,'^sha256:','','i')) <> lower(regexp_replace(content_digest,'^sha256:','','i'))
      OR binding_checksum !~ '^[a-f0-9]{64}$'
      OR producer_revision NOT LIKE 'graphify-execution-membership-v2:%'
      OR lower(binding_checksum) <> encode(public.digest(convert_to(
        'deeds-web-app:' || workspace_revision || ':' || canonical_source_ref || ':' || source_revision || ':' || content_digest || ':' || byte_length::text || ':' || producer_revision,
        'UTF8'), 'sha256'), 'hex');
  IF bad <> 0 THEN RAISE EXCEPTION 'INVALID_STAGED_BINDING_ROWS:%', bad; END IF;
  SELECT count(*) INTO bad FROM stg_binding s
   WHERE NOT EXISTS (SELECT 1 FROM atlas_source_refs r WHERE r.repo_id=s.repo_id AND r.source_ref_key=s.canonical_source_ref);
  IF bad <> 0 THEN RAISE EXCEPTION 'SOURCE_REF_FOREIGN_KEY_MISSING:%', bad; END IF;
  SELECT count(*) INTO bad FROM stg_binding s
    JOIN atlas_workspace_source_bindings b USING (repo_id, workspace_revision, canonical_source_ref)
   WHERE b.source_revision<>s.source_revision OR b.content_digest<>s.content_digest
      OR b.binding_checksum<>s.binding_checksum;
  IF bad <> 0 THEN RAISE EXCEPTION 'EXISTING_BINDING_CONFLICT:%', bad; END IF;
END
$binding_guard$;

-- Insert (append-only; existing rows untouched).
WITH ins AS (
  INSERT INTO atlas_workspace_source_bindings
    (repo_id, workspace_revision, canonical_source_ref, source_revision, content_digest, byte_length,
     source_manifest_ordinal, git_blob_oid, tracked_at_base_commit, dirty_relative_to_base, producer_revision, binding_checksum)
  SELECT s.repo_id, s.workspace_revision, s.canonical_source_ref, s.source_revision, s.content_digest, s.byte_length,
         s.source_manifest_ordinal, s.git_blob_oid, s.tracked_at_base_commit, s.dirty_relative_to_base, s.producer_revision, s.binding_checksum
  FROM stg_binding s
  WHERE EXISTS (SELECT 1 FROM atlas_source_refs r WHERE r.repo_id=s.repo_id AND r.source_ref_key=s.canonical_source_ref)
  ON CONFLICT (repo_id, workspace_revision, canonical_source_ref) DO NOTHING
  RETURNING 1)
SELECT count(*) AS inserted FROM ins;

-- Post-check: bindings now present for the pinned revision; 5d9e6bc6 rows unchanged (compare to pre-image count).
WITH after_counts AS (
  SELECT workspace_revision, count(*)::bigint AS row_count
    FROM atlas_workspace_source_bindings
   WHERE workspace_revision IN (:ws, 'sha256:5d9e6bc6741e5ce2b4bd73f8487557e7e7a7a8fd9382f291fa1170240e57f7f3')
   GROUP BY workspace_revision
)
SELECT p.workspace_revision, p.row_count AS preimage_rows, coalesce(a.row_count, 0) AS observed_rows,
       coalesce(a.row_count, 0)=p.row_count AS unchanged
  FROM binding_preimage p LEFT JOIN after_counts a USING (workspace_revision)
 ORDER BY p.workspace_revision;

-- Rehearsal ends here. This file has no COMMIT path.
ROLLBACK;
