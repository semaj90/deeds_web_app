-- 20261229_pre_reindex_indexes_and_rpc_packet_versions_v1.sql
--
-- Pre-reindex read indexes + additive versioned adaptive-weight RPC packet lifecycle
-- columns on existing public.atlas_rpc_packets (0 rows prior to migration; zero competing tables).
--
-- Design guarantees:
--   1. public.openspec_task_validation_receipt_v1 stays strictly immutable (epoch-0 provenance anchor).
--   2. public.kanban_tasks gets default jsonb_ops GIN index (supports '?', '?|', '?&', and '@>').
--      Note: jsonb_path_ops does NOT support '?'.
--   3. All new columns on public.atlas_rpc_packets are nullable or carry safe defaults so existing
--      INSERT callers (phase-17-hyperrag-indexing-e2e.mjs) keep working unchanged.
--   4. Raw BYTEA payload stays in msgpack (no Base64, no hiddenThoughts/kv_cache/tensors).
--   5. Enforces at most one ACTIVE row per (change_id, declared_id), SHA-256 integrity on msgpack,
--      and canonical_authority = false.
--
-- Re-runnable / idempotent. Approved by operator in chat on 2026-12-29.

BEGIN;

-- 1. Pre-reindex read indexes
CREATE INDEX IF NOT EXISTS idx_kanban_tasks_source_refs_gin
  ON public.kanban_tasks USING gin (source_refs);

CREATE INDEX IF NOT EXISTS idx_openspec_task_validation_receipt_source_ref
  ON public.openspec_task_validation_receipt_v1 (source_ref);

-- 2. Additive versioned adaptive-weight RPC packet columns on public.atlas_rpc_packets
ALTER TABLE public.atlas_rpc_packets
  ADD COLUMN IF NOT EXISTS change_id           text,
  ADD COLUMN IF NOT EXISTS declared_id         text,
  ADD COLUMN IF NOT EXISTS packet_version      integer,
  ADD COLUMN IF NOT EXISTS receipt_ref         text,
  ADD COLUMN IF NOT EXISTS weight_digest       text,
  ADD COLUMN IF NOT EXISTS concept_mask_i64x8  bigint[],
  ADD COLUMN IF NOT EXISTS facet_map_revision  text,
  ADD COLUMN IF NOT EXISTS status              text,
  ADD COLUMN IF NOT EXISTS metric_score        double precision,
  ADD COLUMN IF NOT EXISTS seen_count          bigint NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS helpful_count       bigint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS canonical_authority boolean NOT NULL DEFAULT false;

-- 3. Idempotent CHECK constraints
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'atlas_rpc_packets_version_chk') THEN
    ALTER TABLE public.atlas_rpc_packets
      ADD CONSTRAINT atlas_rpc_packets_version_chk
      CHECK (packet_version IS NULL OR packet_version >= 0);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'atlas_rpc_packets_receipt_ref_chk') THEN
    ALTER TABLE public.atlas_rpc_packets
      ADD CONSTRAINT atlas_rpc_packets_receipt_ref_chk
      CHECK (receipt_ref IS NULL OR receipt_ref ~ '^sha256:[0-9a-f]{64}$');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'atlas_rpc_packets_weight_digest_chk') THEN
    ALTER TABLE public.atlas_rpc_packets
      ADD CONSTRAINT atlas_rpc_packets_weight_digest_chk
      CHECK (
        weight_digest IS NULL
        OR (
          weight_digest ~ '^sha256:[0-9a-f]{64}$'
          AND weight_digest = 'sha256:' || encode(sha256(msgpack), 'hex')
        )
      );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'atlas_rpc_packets_concept_mask_chk') THEN
    ALTER TABLE public.atlas_rpc_packets
      ADD CONSTRAINT atlas_rpc_packets_concept_mask_chk
      CHECK (concept_mask_i64x8 IS NULL OR array_length(concept_mask_i64x8, 1) = 8);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'atlas_rpc_packets_facet_map_rev_chk') THEN
    ALTER TABLE public.atlas_rpc_packets
      ADD CONSTRAINT atlas_rpc_packets_facet_map_rev_chk
      CHECK (facet_map_revision IS NULL OR facet_map_revision ~ '^sha256:[0-9a-f]{64}$');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'atlas_rpc_packets_status_chk') THEN
    ALTER TABLE public.atlas_rpc_packets
      ADD CONSTRAINT atlas_rpc_packets_status_chk
      CHECK (status IS NULL OR status IN ('ACTIVE', 'SUPERSEDED', 'REJECTED'));
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'atlas_rpc_packets_seen_helpful_chk') THEN
    ALTER TABLE public.atlas_rpc_packets
      ADD CONSTRAINT atlas_rpc_packets_seen_helpful_chk
      CHECK (seen_count >= 1 AND helpful_count >= 0);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'atlas_rpc_packets_canonical_authority_chk') THEN
    ALTER TABLE public.atlas_rpc_packets
      ADD CONSTRAINT atlas_rpc_packets_canonical_authority_chk
      CHECK (canonical_authority = false);
  END IF;
END $$;

-- 4. Partial unique indexes for version uniqueness & single ACTIVE pointer swap
CREATE UNIQUE INDEX IF NOT EXISTS uq_atlas_rpc_packets_version_key
  ON public.atlas_rpc_packets (change_id, declared_id, packet_version)
  WHERE change_id IS NOT NULL AND declared_id IS NOT NULL AND packet_version IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_atlas_rpc_packets_active_pointer
  ON public.atlas_rpc_packets (change_id, declared_id)
  WHERE status = 'ACTIVE' AND change_id IS NOT NULL AND declared_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_atlas_rpc_packets_receipt_ref
  ON public.atlas_rpc_packets (receipt_ref)
  WHERE receipt_ref IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_atlas_rpc_packets_facet_rev
  ON public.atlas_rpc_packets (facet_map_revision)
  WHERE facet_map_revision IS NOT NULL;

COMMIT;
