-- Extend the existing case-authorized mesh metadata owner; this is not a new asset store.
-- Scene-wide time/weather/particle settings remain in scene_document_revisions.manifest.
ALTER TABLE public.scene_asset_mesh_metadata
  ADD COLUMN IF NOT EXISTS taxonomy_ids text[] NOT NULL DEFAULT '{}'::text[],
  ADD COLUMN IF NOT EXISTS authoring jsonb NOT NULL
    DEFAULT '{"schema":"atlas.scene-asset-authoring.v1","paletteId":null,"parts":[]}'::jsonb;

ALTER TABLE public.scene_asset_mesh_metadata
  ADD CONSTRAINT scene_asset_mesh_metadata_taxonomy_ids_ck
    CHECK (cardinality(taxonomy_ids) <= 64 AND array_position(taxonomy_ids, NULL) IS NULL),
  ADD CONSTRAINT scene_asset_mesh_metadata_authoring_ck
    CHECK (authoring->>'schema' = 'atlas.scene-asset-authoring.v1'
      AND jsonb_typeof(authoring->'parts') = 'array'
      AND jsonb_array_length(authoring->'parts') <= 128);

CREATE INDEX scene_asset_mesh_metadata_taxonomy_ids_gin_idx
  ON public.scene_asset_mesh_metadata USING gin (taxonomy_ids);
CREATE INDEX scene_asset_mesh_metadata_authoring_gin_idx
  ON public.scene_asset_mesh_metadata USING gin (authoring jsonb_path_ops);
