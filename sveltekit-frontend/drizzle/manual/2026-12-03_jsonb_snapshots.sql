-- Schema-only PG18 JSONB snapshot tables for bounded analysis/evidence snapshots.
-- Do NOT execute DDL against live PostgreSQL without explicit operator approval.

CREATE TABLE IF NOT EXISTS public.atlas_analysis_jsonb_snapshots (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id TEXT NOT NULL,
    actor_id TEXT NOT NULL,
    analysis_job_id TEXT NOT NULL,
    object_key TEXT NOT NULL,
    snapshot_kind TEXT NOT NULL,
    schema_version TEXT NOT NULL DEFAULT 'atlas.jsonb-snapshot.v1',
    content_sha256 TEXT NOT NULL,
    snapshot JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMPTZ
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_atlas_analysis_jsonb_snapshots_job_kind
    ON public.atlas_analysis_jsonb_snapshots (workspace_id, analysis_job_id, snapshot_kind, content_sha256);

CREATE INDEX IF NOT EXISTS idx_atlas_analysis_jsonb_snapshots_workspace_created
    ON public.atlas_analysis_jsonb_snapshots (workspace_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_atlas_analysis_jsonb_snapshots_object_key
    ON public.atlas_analysis_jsonb_snapshots (object_key);

CREATE INDEX IF NOT EXISTS idx_atlas_analysis_jsonb_snapshots_gin_path_ops
    ON public.atlas_analysis_jsonb_snapshots USING GIN (snapshot jsonb_path_ops);
