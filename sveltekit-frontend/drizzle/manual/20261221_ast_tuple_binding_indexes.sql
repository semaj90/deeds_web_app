-- Multi-column indexes for EG2 chunk -> AST declaration binding and later OBO tuple / CST modeling.
-- Pre-image (2026-12-21): atlas_ast_nodes has single-column btrees on relative_path and source_revision only;
-- atlas_ontology_linked_tuples (0 rows) has no index on tree_node_id. Additive only; nothing is dropped.
-- Not in the Drizzle journal; apply with psql -v ON_ERROR_STOP=1.
SET lock_timeout = '10s';

CREATE INDEX IF NOT EXISTS idx_aan_path_revision_lines
  ON atlas_ast_nodes (relative_path, source_revision, line_start, line_end)
  WHERE superseded_by IS NULL;

CREATE INDEX IF NOT EXISTS idx_aolt_tree_node_kind_lifecycle
  ON atlas_ontology_linked_tuples (tree_node_id, label_kind, lifecycle)
  WHERE tree_node_id IS NOT NULL;

-- Post-check
SELECT indexrelid::regclass::text AS index_name, indisvalid
  FROM pg_index
 WHERE indexrelid::regclass::text IN ('idx_aan_path_revision_lines', 'idx_aolt_tree_node_kind_lifecycle')
 ORDER BY 1;
