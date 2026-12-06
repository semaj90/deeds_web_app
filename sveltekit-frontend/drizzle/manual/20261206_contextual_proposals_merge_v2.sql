-- contextual_proposals v2 merge (DRAFT, not applied). Owner: src/lib/server/ai/contextual-proposals-v1.ts.
--
-- Merges the fields of RecommendationProposalV1 (atlas/recommendation/recommendation-contract-v1.ts) and the
-- correlation/receipt link fields into the one proposal table, so there is one persisted proposal contract.
-- Pre-image (read 2026-12-06): contextual_proposals exists with 0 rows; 10 CHECKs; indexes pkey and (task_id, rank).
-- Additive only: seven nullable columns plus one defaulted column and three CHECKs. No existing row can violate them.
--
-- Rule: qualification = 'QUALIFIED' requires a context_manifest_checksum. ADVISORY and ABSTAIN may leave it NULL so the
-- openspec:workboard_recommend path is not blocked on the stale Graphify snapshot. confidence stays NULL (existing CHECK).
-- Checksums use the same 64 lowercase hex form (no 'sha256:' prefix) as RecommendationProposalV1.
--
-- Apply only with explicit operator approval, via psql with ON_ERROR_STOP=1 in autocommit mode.
-- Post-check: the 8 columns exist; 0 rows; QUALIFIED without a checksum is rejected; ADVISORY with NULL is accepted.
-- Down: ALTER TABLE contextual_proposals DROP COLUMN IF EXISTS <each column below>; (the CHECKs drop with their columns).

ALTER TABLE public.contextual_proposals
  ADD COLUMN IF NOT EXISTS qualification text NOT NULL DEFAULT 'ADVISORY',
  ADD COLUMN IF NOT EXISTS context_manifest_checksum text,
  ADD COLUMN IF NOT EXISTS ranker_revision text,
  ADD COLUMN IF NOT EXISTS thread_id text,
  ADD COLUMN IF NOT EXISTS turn_id text,
  ADD COLUMN IF NOT EXISTS run_id text,
  ADD COLUMN IF NOT EXISTS evidence_digest text,
  ADD COLUMN IF NOT EXISTS receipt_ref text;

ALTER TABLE public.contextual_proposals
  ADD CONSTRAINT contextual_proposals_qualification_check
    CHECK (qualification IN ('ADVISORY', 'QUALIFIED', 'ABSTAIN')),
  ADD CONSTRAINT contextual_proposals_manifest_checksum_check
    CHECK (context_manifest_checksum IS NULL OR context_manifest_checksum ~ '^[a-f0-9]{64}$'),
  ADD CONSTRAINT contextual_proposals_qualified_requires_manifest_check
    CHECK (qualification <> 'QUALIFIED' OR context_manifest_checksum IS NOT NULL),
  ADD CONSTRAINT contextual_proposals_evidence_digest_check
    CHECK (evidence_digest IS NULL OR evidence_digest ~ '^[a-f0-9]{64}$');

CREATE INDEX IF NOT EXISTS contextual_proposals_thread_turn_idx
  ON public.contextual_proposals (thread_id, turn_id)
  WHERE thread_id IS NOT NULL;
