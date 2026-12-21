-- openspec_task_summary_v1: additive, derived, non-canonical task summaries.
-- PRE-IMAGE: table does not exist (verified read-only 2026-12-21). No existing table is altered.
-- Key is (task_hash, summary_revision); EXTRACTIVE vs ORNITH kept distinct via summary_kind.
-- No vector column: EG2 / representation identity is a separate gate.
CREATE TABLE IF NOT EXISTS openspec_task_summary_v1 (
  task_hash text NOT NULL,
  summary_revision text NOT NULL,
  canonical_task_key_candidate text,
  source_ref text NOT NULL,
  change_id text NOT NULL,
  summary_kind text NOT NULL CHECK (summary_kind IN ('EXTRACTIVE','ORNITH')),
  summary_text text NOT NULL CHECK (length(btrim(summary_text)) > 0),
  keywords jsonb NOT NULL DEFAULT '[]'::jsonb,
  triage_class text,
  risk_tier integer,
  cluster_id integer,
  input_sha256 text NOT NULL,
  producer text NOT NULL,
  canonical_authority boolean NOT NULL DEFAULT false CHECK (canonical_authority = false),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (task_hash, summary_revision, summary_kind)
);
CREATE INDEX IF NOT EXISTS idx_openspec_task_summary_v1_change ON openspec_task_summary_v1 (change_id);
CREATE INDEX IF NOT EXISTS idx_openspec_task_summary_v1_source ON openspec_task_summary_v1 (source_ref);
-- POST-CHECK: SELECT count(*) FROM openspec_task_summary_v1; -- expect 0 before load
