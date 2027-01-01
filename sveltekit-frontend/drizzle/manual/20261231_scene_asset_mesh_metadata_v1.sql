-- Pre-image (2026-12-31, legal_ai_db): scene_asset_mesh_metadata does not exist.
-- scene_assets rejects UPDATE (trigger scene_assets_immutable_trg), so editable search fields live here.
-- Labels and codes are caller-supplied descriptions, never evidence.
CREATE TABLE IF NOT EXISTS public.scene_asset_mesh_metadata (
  asset_id       uuid PRIMARY KEY REFERENCES public.scene_assets(asset_id) ON DELETE RESTRICT,
  label          text NOT NULL,
  taxonomy_code  smallint NOT NULL,
  lod            smallint NOT NULL,
  triangle_count integer NOT NULL,
  feature_mask   bytea NOT NULL DEFAULT decode(repeat('00', 32), 'hex'),
  updated_by     integer NOT NULL,
  updated_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT scene_asset_mesh_metadata_label_ck CHECK (label = btrim(label) AND char_length(label) BETWEEN 1 AND 120),
  CONSTRAINT scene_asset_mesh_metadata_taxonomy_ck CHECK (taxonomy_code BETWEEN 0 AND 255),
  CONSTRAINT scene_asset_mesh_metadata_lod_ck CHECK (lod BETWEEN 0 AND 2),
  CONSTRAINT scene_asset_mesh_metadata_triangles_ck CHECK (triangle_count > 0),
  CONSTRAINT scene_asset_mesh_metadata_mask_ck CHECK (octet_length(feature_mask) = 32)
);
CREATE INDEX IF NOT EXISTS scene_asset_mesh_metadata_label_idx ON public.scene_asset_mesh_metadata (label);
