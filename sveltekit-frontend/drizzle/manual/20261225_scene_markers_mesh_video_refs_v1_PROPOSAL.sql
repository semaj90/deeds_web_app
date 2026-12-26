-- MARK-02 / MARK-03: mesh asset and video frame references for scene_markers.
-- APPLIED 2026-12-25 to legal_ai_db (port 5434) with operator approval, after a rollback rehearsal. File name kept.
-- Pre-image: scene_markers (scene_markers.sql + scene_markers_anchor.sql) and
-- scene_assets (scene_document_revisions.sql) exist; none of the four columns below exist.
-- Additive and nullable: existing rows stay valid and read back as UNVERIFIABLE
-- (src/lib/server/scene/marker-anchor-binding-v1.ts).
-- Not enforced here: asset case_id must equal marker case_id (scene_assets has no matching
-- composite key referenced by this file), triangle_index < triangle count, and "a video anchor
-- must have a frame" (media type lives on evidence). The writer must check all three.

ALTER TABLE scene_markers ADD COLUMN IF NOT EXISTS mesh_asset_id uuid;
ALTER TABLE scene_markers ADD COLUMN IF NOT EXISTS mesh_asset_sha256 text;
ALTER TABLE scene_markers ADD COLUMN IF NOT EXISTS frame_index integer;
ALTER TABLE scene_markers ADD COLUMN IF NOT EXISTS frame_pts_us bigint;

DO $$ BEGIN
  ALTER TABLE scene_markers ADD CONSTRAINT scene_markers_mesh_asset_fk
    FOREIGN KEY (mesh_asset_id) REFERENCES scene_assets(asset_id) ON DELETE RESTRICT;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE scene_markers ADD CONSTRAINT scene_markers_mesh_asset_ref_check
    CHECK ((mesh_asset_id IS NULL AND mesh_asset_sha256 IS NULL) OR (
      anchor_kind IS NOT DISTINCT FROM 'MESH_SURFACE'
      AND mesh_asset_id IS NOT NULL AND mesh_asset_sha256 IS NOT NULL
      AND mesh_asset_sha256 ~ '^[0-9a-f]{64}$'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE scene_markers ADD CONSTRAINT scene_markers_video_frame_ref_check
    CHECK ((frame_index IS NULL AND frame_pts_us IS NULL) OR (
      anchor_kind IS NOT DISTINCT FROM 'IMAGE_UV'
      AND frame_index IS NOT NULL AND frame_pts_us IS NOT NULL
      AND frame_index >= 0 AND frame_pts_us >= 0
      AND source_revision IS NOT NULL));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Post-check (expect 4 columns and 3 constraints):
-- SELECT column_name FROM information_schema.columns WHERE table_name = 'scene_markers'
--   AND column_name IN ('mesh_asset_id','mesh_asset_sha256','frame_index','frame_pts_us');
-- SELECT conname FROM pg_constraint WHERE conrelid = 'scene_markers'::regclass
--   AND conname IN ('scene_markers_mesh_asset_fk','scene_markers_mesh_asset_ref_check','scene_markers_video_frame_ref_check');
