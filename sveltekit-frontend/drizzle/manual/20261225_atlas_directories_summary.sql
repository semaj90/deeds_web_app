-- atlas_directories: per-directory title/summary. Additive, nullable columns only.
-- Pre-image (2026-12-25): 7 columns (id, repo_id, directory_path, parent_directory_path,
-- depth, created_at, updated_at), 0 rows.
-- Summaries are derived search hints, never source authority.
ALTER TABLE atlas_directories
  ADD COLUMN IF NOT EXISTS title text,
  ADD COLUMN IF NOT EXISTS summary text,
  ADD COLUMN IF NOT EXISTS summary_model text,
  ADD COLUMN IF NOT EXISTS summary_input_sha256 text,
  ADD COLUMN IF NOT EXISTS stats jsonb,
  ADD COLUMN IF NOT EXISTS summarized_at timestamptz;
-- Post-check: 13 columns.
