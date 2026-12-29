/**
 * Excludes legacy duplicate rows and retired obsidian-vault mirror rows from search results
 * (rows are kept in PG18 — never deleted — because atlas_packet_chunk_lineage still references them).
 *
 * Legacy duplicate = a codebase_chunk_index row with no source_revision and no line numbers whose
 * path also exists under `sveltekit-frontend/`: an older ingestion that stored frontend-relative paths.
 * Measured 2026-12-22: 35,076 legacy twin rows. Measured 2026-12-29: 7,964 obsidian-vault rows
 * (7,964 atlas_packet_chunk_lineage refs, 4,063 atlas_packets refs).
 * Apply on the OUTER query layer so ParadeDB TopKScanExecState stays intact.
 */
export function excludeLegacyDuplicateChunkSql(alias: string): string {
  if (!/^[a-z_][a-z0-9_]*$/.test(alias)) throw new Error('INVALID_SQL_ALIAS');
  return `(
    ${alias}.relative_path NOT LIKE 'sveltekit-frontend/docs/obsidian-vault/%'
    AND ${alias}.relative_path NOT LIKE 'docs/obsidian-vault/%'
    AND NOT (${alias}.source_revision IS NULL AND ${alias}.line_start IS NULL AND EXISTS (
      SELECT 1 FROM codebase_chunk_index legacy_twin
      WHERE legacy_twin.relative_path = 'sveltekit-frontend/' || ${alias}.relative_path))
  )`;
}
