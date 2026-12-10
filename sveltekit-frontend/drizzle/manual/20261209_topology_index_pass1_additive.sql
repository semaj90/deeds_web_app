-- Pass 1 (additive only): atlas_topology_index alignment columns for SOM 20x20, KMeans, AE latent, topology revision.
-- Pre-image (2026-12-09 read-only): 0021 shape, 67,189 rows, columns below NOT present:
--   som_bmu_row, som_bmu_col, kmeans_cluster_id, kmeans_run_id, latent_64_vec, topology_revision
-- Existing latent_64 (bytea) is a payload and is NOT changed; the vector column is latent_64_vec.
-- No data is written. Every column is nullable. NULL means "not measured", never zero.
-- Apply only after explicit approval. Rehearse with ROLLBACK first (see .tmp/review/ rehearsal).

BEGIN;

ALTER TABLE atlas_topology_index
  ADD COLUMN IF NOT EXISTS som_bmu_row integer,
  ADD COLUMN IF NOT EXISTS som_bmu_col integer,
  ADD COLUMN IF NOT EXISTS kmeans_cluster_id integer,
  ADD COLUMN IF NOT EXISTS kmeans_run_id uuid,  -- durable batch id: UUIDv7 per repo UUID policy (writer sets it; no default so NULL stays "not measured")
  ADD COLUMN IF NOT EXISTS latent_64_vec vector(64),
  ADD COLUMN IF NOT EXISTS topology_revision text;

-- Grid bounds for the 20x20 SOM (NOT VALID: existing rows are NULL, so no scan is forced).
ALTER TABLE atlas_topology_index
  ADD CONSTRAINT atlas_topology_som_bmu_bounds
  CHECK ((som_bmu_row IS NULL AND som_bmu_col IS NULL)
      OR (som_bmu_row BETWEEN 0 AND 19 AND som_bmu_col BETWEEN 0 AND 19))
  NOT VALID;

-- Identity-adjacent btree indexes for exact filters and joins.
CREATE INDEX IF NOT EXISTS idx_topo_som_bmu ON atlas_topology_index (som_bmu_row, som_bmu_col);
CREATE INDEX IF NOT EXISTS idx_topo_kmeans_run ON atlas_topology_index (kmeans_run_id, kmeans_cluster_id);
CREATE INDEX IF NOT EXISTS idx_topo_revision ON atlas_topology_index (topology_revision);

-- Vector index on the AE latent (pgvector 0.8.3). HNSW: no training step, safe on an empty column.
CREATE INDEX IF NOT EXISTS idx_topo_latent64_hnsw ON atlas_topology_index USING hnsw (latent_64_vec vector_cosine_ops);

COMMIT;

-- Post-checks (run after apply; each must return the stated value):
--   SELECT count(*) FROM atlas_topology_index;                                -- unchanged from pre-image (67189)
--   SELECT count(*) FROM atlas_topology_index WHERE som_bmu_row IS NOT NULL;  -- 0 right after apply
--   SELECT conname, convalidated FROM pg_constraint WHERE conname = 'atlas_topology_som_bmu_bounds';  -- f (NOT VALID)
