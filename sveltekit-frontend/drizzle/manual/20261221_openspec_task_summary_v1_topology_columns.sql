-- Additive ALTER on openspec_task_summary_v1 (0 rows at draft time; PRE-IMAGE verified 2026-12-21).
-- All new columns NULLABLE: unavailable = NULL, never 0. Float checks avoid isfinite() (removed for float8 in PG18).
-- Naming follows atlas_topology_index (x_cosine,y_graph,z_som,w_authority) and atlas_summary_layers (som_x,som_y). cluster_id stays the K-means id.
ALTER TABLE openspec_task_summary_v1
  ADD COLUMN IF NOT EXISTS lsp_language text,
  ADD COLUMN IF NOT EXISTS emeans_cluster integer,
  ADD COLUMN IF NOT EXISTS som_x integer,
  ADD COLUMN IF NOT EXISTS som_y integer,
  ADD COLUMN IF NOT EXISTS topo_x_cosine double precision,
  ADD COLUMN IF NOT EXISTS topo_y_graph double precision,
  ADD COLUMN IF NOT EXISTS topo_z_som double precision,
  ADD COLUMN IF NOT EXISTS topo_w_authority double precision,
  ADD COLUMN IF NOT EXISTS feature_revision text,
  ADD COLUMN IF NOT EXISTS topology_revision text,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='openspec_task_summary_v1_som_bounds_chk') THEN
    ALTER TABLE openspec_task_summary_v1 ADD CONSTRAINT openspec_task_summary_v1_som_bounds_chk
      CHECK ((som_x IS NULL OR som_x BETWEEN 0 AND 19) AND (som_y IS NULL OR som_y BETWEEN 0 AND 19));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='openspec_task_summary_v1_topo_finite_chk') THEN
    ALTER TABLE openspec_task_summary_v1 ADD CONSTRAINT openspec_task_summary_v1_topo_finite_chk
      CHECK (COALESCE(topo_x_cosine,0) NOT IN ('NaN'::float8,'Infinity'::float8,'-Infinity'::float8)
         AND COALESCE(topo_y_graph,0) NOT IN ('NaN'::float8,'Infinity'::float8,'-Infinity'::float8)
         AND COALESCE(topo_z_som,0) NOT IN ('NaN'::float8,'Infinity'::float8,'-Infinity'::float8)
         AND COALESCE(topo_w_authority,0) NOT IN ('NaN'::float8,'Infinity'::float8,'-Infinity'::float8));
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS idx_openspec_task_summary_v1_som ON openspec_task_summary_v1 (som_x, som_y) WHERE som_x IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_openspec_task_summary_v1_cluster ON openspec_task_summary_v1 (cluster_id, emeans_cluster);
-- UPSERT TEMPLATE (idempotent; refreshes derived fields, never touches canonical_authority or created_at):
-- INSERT INTO openspec_task_summary_v1 (task_hash,summary_revision,summary_kind,source_ref,change_id,summary_text,input_sha256,producer, ...)
-- VALUES (...) ON CONFLICT (task_hash,summary_revision,summary_kind) DO UPDATE SET
--   summary_text=EXCLUDED.summary_text, keywords=EXCLUDED.keywords, cluster_id=EXCLUDED.cluster_id, emeans_cluster=EXCLUDED.emeans_cluster,
--   som_x=EXCLUDED.som_x, som_y=EXCLUDED.som_y, lsp_language=EXCLUDED.lsp_language, topo_x_cosine=EXCLUDED.topo_x_cosine,
--   topo_y_graph=EXCLUDED.topo_y_graph, topo_z_som=EXCLUDED.topo_z_som, topo_w_authority=EXCLUDED.topo_w_authority,
--   feature_revision=EXCLUDED.feature_revision, topology_revision=EXCLUDED.topology_revision, input_sha256=EXCLUDED.input_sha256, updated_at=now()
--   WHERE openspec_task_summary_v1.input_sha256 IS DISTINCT FROM EXCLUDED.input_sha256
--      OR openspec_task_summary_v1.cluster_id IS DISTINCT FROM EXCLUDED.cluster_id
--      OR openspec_task_summary_v1.emeans_cluster IS DISTINCT FROM EXCLUDED.emeans_cluster
--      OR openspec_task_summary_v1.som_x IS DISTINCT FROM EXCLUDED.som_x
--      OR openspec_task_summary_v1.som_y IS DISTINCT FROM EXCLUDED.som_y
--      OR openspec_task_summary_v1.lsp_language IS DISTINCT FROM EXCLUDED.lsp_language
--      OR openspec_task_summary_v1.topo_x_cosine IS DISTINCT FROM EXCLUDED.topo_x_cosine
--      OR openspec_task_summary_v1.topo_y_graph IS DISTINCT FROM EXCLUDED.topo_y_graph
--      OR openspec_task_summary_v1.topo_z_som IS DISTINCT FROM EXCLUDED.topo_z_som
--      OR openspec_task_summary_v1.topo_w_authority IS DISTINCT FROM EXCLUDED.topo_w_authority
--      OR openspec_task_summary_v1.feature_revision IS DISTINCT FROM EXCLUDED.feature_revision
--      OR openspec_task_summary_v1.topology_revision IS DISTINCT FROM EXCLUDED.topology_revision;
