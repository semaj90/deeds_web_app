-- PROPOSAL ONLY — UNAPPLIED (requires operator review before live apply).
-- Additive PostgreSQL 18.7 registry uniting images/textures, WGSL/GLSL shaders, 3D models,
-- parametric primitives/blueprints, and SeaweedFS `.bin` atlas buckets indexed by (row, col)
-- and byte offsets. Reuses existing tables without duplicating them:
--   - public.asset_primitives (10 rows live)
--   - public.asset_blueprints (3 rows live)
--   - public.scene_assets     (3 rows live, bucket: 'atlas-artifacts')
--   - public.courtroom_models (11 rows live)
--
-- Rollback rehearsal verified in a rolled-back transaction against PG 18.7 (no live writes).

BEGIN;

-- 1. Binary / Atlas container buckets (SeaweedFS S3 keys, `.bin` LUT/CHR sheets, texture atlases)
CREATE TABLE IF NOT EXISTS public.asset_bin_buckets_v1 (
    bucket_id        TEXT PRIMARY KEY CHECK (bucket_id ~ '^[a-z0-9][a-z0-9._:-]{1,95}$'),
    bucket_name      TEXT NOT NULL DEFAULT 'atlas-artifacts',
    object_key       TEXT NOT NULL,
    format           TEXT NOT NULL CHECK (format IN ('chr_bin', 'pfb1_bin', 'palette_lut', 'texture_atlas', 'glb_bundle', 'wgsl_bundle')),
    grid_rows        INT NOT NULL CHECK (grid_rows > 0),
    grid_cols        INT NOT NULL CHECK (grid_cols > 0),
    tile_width_px    INT CHECK (tile_width_px IS NULL OR tile_width_px > 0),
    tile_height_px   INT CHECK (tile_height_px IS NULL OR tile_height_px > 0),
    bpp              SMALLINT CHECK (bpp IS NULL OR bpp IN (1, 2, 4, 8, 16, 24, 32)),
    stride_bytes     INT CHECK (stride_bytes IS NULL OR stride_bytes > 0),
    total_bytes      BIGINT NOT NULL CHECK (total_bytes >= 0),
    sha256           TEXT NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
    metadata         JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (bucket_name, object_key)
);

CREATE INDEX IF NOT EXISTS idx_abb_format_dims
    ON public.asset_bin_buckets_v1 (format, grid_rows, grid_cols);
CREATE INDEX IF NOT EXISTS idx_abb_metadata_gin
    ON public.asset_bin_buckets_v1 USING GIN (metadata jsonb_path_ops);

-- 2. Unified indexed asset entries (images, shaders, 3D models, primitives, blueprints, bin tiles)
CREATE TABLE IF NOT EXISTS public.asset_registry_entries_v1 (
    entry_key            TEXT PRIMARY KEY CHECK (entry_key ~ '^[a-z0-9][a-z0-9._:/-]{1,159}$'),
    asset_kind           TEXT NOT NULL CHECK (asset_kind IN ('image', 'shader', 'model_3d', 'primitive', 'blueprint', 'bin_tile')),
    format               TEXT NOT NULL CHECK (format IN ('png', 'webp', 'jpg', 'canvas_rgba', 'wgsl', 'glsl', 'glb', 'gltf', 'obj', 'spz', 'fbx', 'bin', 'json')),
    label                TEXT NOT NULL,
    renderer             TEXT NOT NULL DEFAULT 'both' CHECK (renderer IN ('webgl2', 'webgpu', 'both', 'offline')),
    source_uri           TEXT NOT NULL,
    sha256               TEXT NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
    bucket_id            TEXT REFERENCES public.asset_bin_buckets_v1(bucket_id) ON DELETE SET NULL,
    scene_asset_id       UUID REFERENCES public.scene_assets(asset_id) ON DELETE SET NULL,
    primitive_slug       TEXT,
    blueprint_name       TEXT,
    ontology_concept_id  TEXT,
    atlas_row            INT CHECK (atlas_row IS NULL OR atlas_row >= 0),
    atlas_col            INT CHECK (atlas_col IS NULL OR atlas_col >= 0),
    byte_offset          BIGINT CHECK (byte_offset IS NULL OR byte_offset >= 0),
    byte_length          BIGINT NOT NULL DEFAULT 0 CHECK (byte_length >= 0),
    width_px             INT CHECK (width_px IS NULL OR width_px > 0),
    height_px            INT CHECK (height_px IS NULL OR height_px > 0),
    bpp                  SMALLINT CHECK (bpp IS NULL OR bpp IN (1, 2, 4, 8, 16, 24, 32)),
    tri_count            INT CHECK (tri_count IS NULL OR tri_count >= 0),
    tags                 TEXT[] NOT NULL DEFAULT '{}'::text[],
    metadata             JSONB NOT NULL DEFAULT '{}'::jsonb,
    search_tsv           TSVECTOR GENERATED ALWAYS AS (
        to_tsvector(
            'english',
            coalesce(entry_key, '') || ' ' ||
            coalesce(label, '') || ' ' ||
            coalesce(ontology_concept_id, '') || ' ' ||
            coalesce(source_uri, '')
        )
    ) STORED,
    created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT are_row_col_paired CHECK ((atlas_row IS NULL) = (atlas_col IS NULL)),
    CONSTRAINT are_bucket_requires_cell CHECK (bucket_id IS NULL OR (atlas_row IS NOT NULL AND atlas_col IS NOT NULL))
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_are_bucket_row_col
    ON public.asset_registry_entries_v1 (bucket_id, atlas_row, atlas_col)
    WHERE bucket_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_are_bucket_byte_range
    ON public.asset_registry_entries_v1 (bucket_id, byte_offset, byte_length)
    WHERE bucket_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_are_kind_format_renderer
    ON public.asset_registry_entries_v1 (asset_kind, format, renderer);
CREATE INDEX IF NOT EXISTS idx_are_ontology
    ON public.asset_registry_entries_v1 (ontology_concept_id, asset_kind)
    WHERE ontology_concept_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_are_sha256
    ON public.asset_registry_entries_v1 (sha256);
CREATE INDEX IF NOT EXISTS idx_are_tags_gin
    ON public.asset_registry_entries_v1 USING GIN (tags);
CREATE INDEX IF NOT EXISTS idx_are_metadata_gin
    ON public.asset_registry_entries_v1 USING GIN (metadata jsonb_path_ops);
CREATE INDEX IF NOT EXISTS idx_are_search_tsv
    ON public.asset_registry_entries_v1 USING GIN (search_tsv);

COMMIT;
