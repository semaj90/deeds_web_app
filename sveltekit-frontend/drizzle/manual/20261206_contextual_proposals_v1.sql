-- contextual_proposals v1 (DRAFT, not applied). Owner: src/lib/server/ai/contextual-proposals-v1.ts (ContextualProposalV1).
--
-- Pre-image (read 2026-12-05): no table named contextual_proposals or *proposal* exists in legal_ai_db (PostgreSQL 18.4, pgvector 0.8.3).
-- Why a new table: atlas_agent_action_events is an execution ledger (checksummed, sequence-numbered) and kanban_tasks is task
-- lifecycle state (4,515 rows). Neither can hold proposal-only rows without mixing semantics.
-- Additive only. Creates one table and one index. No existing rows change.
--
-- Invariants enforced by CHECK: status is PROPOSAL_ONLY, execution_allowed is false, confidence stays NULL until a calibration
-- receipt exists, revisions are sha256:<64 hex>, evidence_refs is a non-empty array (ungrounded candidates are never stored).
-- task_id has no foreign key on purpose: proposals may exist without a kanban task.
--
-- Apply only with explicit operator approval, via psql in autocommit mode with ON_ERROR_STOP=1.
-- Post-check: table exists; 0 rows; both guard CHECKs reject execution_allowed=true and a non-null confidence.
-- Down: DROP TABLE IF EXISTS contextual_proposals;  (safe only while the table has no rows that must be kept)

CREATE TABLE IF NOT EXISTS public.contextual_proposals (
  proposal_id          text PRIMARY KEY,
  task_id              text,
  candidate_id         text NOT NULL,
  action_id            text NOT NULL,
  title                text NOT NULL,
  rationale            text NOT NULL,
  rank                 integer NOT NULL CHECK (rank >= 1),
  relative_score_share numeric(7,4) CHECK (relative_score_share IS NULL OR (relative_score_share >= 0 AND relative_score_share <= 1)),
  confidence           numeric CHECK (confidence IS NULL),
  workspace_revision   text CHECK (workspace_revision IS NULL OR workspace_revision ~ '^sha256:[a-f0-9]{64}$'),
  source_revision      text NOT NULL CHECK (source_revision ~ '^sha256:[a-f0-9]{64}$'),
  evidence_refs        jsonb NOT NULL CHECK (jsonb_typeof(evidence_refs) = 'array' AND jsonb_array_length(evidence_refs) > 0),
  required_tools       jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(required_tools) = 'array'),
  prerequisites        jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(prerequisites) = 'array'),
  status               text NOT NULL DEFAULT 'PROPOSAL_ONLY' CHECK (status = 'PROPOSAL_ONLY'),
  execution_allowed    boolean NOT NULL DEFAULT false CHECK (execution_allowed = false),
  created_at           timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS contextual_proposals_task_rank_idx
  ON public.contextual_proposals (task_id, rank);
