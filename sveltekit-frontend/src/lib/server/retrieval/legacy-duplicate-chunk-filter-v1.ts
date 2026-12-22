/**
 * Excludes legacy duplicate rows from search results (rows are kept, never deleted).
 *
 * Legacy duplicate = a codebase_chunk_index row with no source_revision and no line numbers whose
 * path also exists under `sveltekit-frontend/`: an older ingestion that stored frontend-relative paths.
 * Measured 2026-12-22: 35,076 rows, none with a path that exists at the repository root.
 * The Go keyword endpoint (services/go-retrieval-service/main.go, httpSearchBM25) carries the same predicate.
 */
export function excludeLegacyDuplicateChunkSql(alias: string): string {
  if (!/^[a-z_][a-z0-9_]*$/.test(alias)) throw new Error('INVALID_SQL_ALIAS');
  return `NOT (${alias}.source_revision IS NULL AND ${alias}.line_start IS NULL AND EXISTS (
    SELECT 1 FROM codebase_chunk_index legacy_twin
    WHERE legacy_twin.relative_path = 'sveltekit-frontend/' || ${alias}.relative_path))`;
}
