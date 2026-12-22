import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';

// Catalog only. No schema creation or mutation is permitted in this audit.
const client = new pg.Client({
  connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)),
  connectionTimeoutMillis: 5000,
  statement_timeout: 10000,
});
try {
  await client.connect();
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const columns = await client.query(`
    SELECT table_name, column_name, data_type, udt_name, is_nullable
    FROM information_schema.columns
    WHERE table_schema = 'public' AND (
      table_name IN ('atlas_packet_chunk_lineage','atlas_workspace_source_bindings',
        'atlas_packet_features','codebase_chunk_index','codebase_chunk_eg2_embeddings',
        'packet_binary_registry','atlas_packet_identity_registry_v1','atlas_symbol_registry',
        'atlas_symbol_versions','atlas_ast_nodes')
      OR column_name IN ('feature_mask_u16','rank_features_13d','feature_availability_mask')
    ) ORDER BY table_name, ordinal_position`);
  const indexes = await client.query(`
    SELECT tablename, indexname, indexdef FROM pg_indexes
    WHERE schemaname = 'public' AND tablename IN
      ('atlas_packet_chunk_lineage','atlas_workspace_source_bindings','atlas_packet_features',
       'codebase_chunk_index','codebase_chunk_eg2_embeddings')
    ORDER BY tablename, indexname`);
  const constraints = await client.query(`
    SELECT t.relname AS table_name, c.conname AS constraint_name, c.contype AS type,
      pg_get_constraintdef(c.oid) AS definition FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'public' AND t.relname IN ('atlas_packet_chunk_lineage',
      'atlas_workspace_source_bindings','atlas_packet_features','codebase_chunk_index',
      'codebase_chunk_eg2_embeddings','packet_binary_registry','atlas_packet_identity_registry_v1')
    ORDER BY t.relname, c.conname`);
  const usage = await client.query(`
    SELECT relname AS table_name, indexrelname AS index_name, idx_scan::text AS scans,
      idx_tup_read::text AS tuples_read, idx_tup_fetch::text AS tuples_fetched
    FROM pg_stat_user_indexes WHERE schemaname = 'public' AND relname IN
      ('atlas_packet_chunk_lineage','atlas_workspace_source_bindings','atlas_packet_features',
       'codebase_chunk_index','codebase_chunk_eg2_embeddings','packet_binary_registry',
       'atlas_packet_identity_registry_v1') ORDER BY relname, indexrelname`);
  console.log(JSON.stringify({ schema: 'atlas.rank-lineage-catalog.v1',
    mode: 'READ_ONLY', writesPerformed: false, columns: columns.rows, indexes: indexes.rows,
    constraints: constraints.rows, indexUsage: usage.rows }, null, 2));
  await client.query('ROLLBACK');
} finally {
  await client.end();
}
