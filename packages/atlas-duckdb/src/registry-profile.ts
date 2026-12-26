export interface RegistryProfileRow {
  packetKey: string | null | undefined;
  sourceRef: string | null | undefined;
  sourceTable: string | null | undefined;
  joinMethod: string | null | undefined;
  fallbackUsed: boolean;
  contentHashStatus: string | null | undefined;
  contentHash: string | null | undefined;
}

export interface DuckDbRegistryProfile {
  rowCount: number;
  normalizedRecords: number;
  fallbackRecords: number;
  unresolvedRecords: number;
  missingContentHashRecords: number;
  schemaValidationFailures: number;
  countsBySourceTable: Record<string, number>;
  countsByJoinMethod: Record<string, number>;
  countsByContentHashStatus: Record<string, number>;
}

/**
 * Pure, deterministic registry row profiler matching the contract consumed by
 * `scripts/atlas/materialize-registry-structural-lexical-domain.mts` and
 * `sveltekit-frontend/src/lib/server/analysis/duckdb-registry.test.ts`.
 * Does not touch canonical stores.
 */
export async function profileRegistryRowsWithDuckDb(
  rows: readonly RegistryProfileRow[],
): Promise<DuckDbRegistryProfile> {
  const countsBySourceTable: Record<string, number> = {};
  const countsByJoinMethod: Record<string, number> = {};
  const countsByContentHashStatus: Record<string, number> = {};

  let normalizedRecords = 0;
  let fallbackRecords = 0;
  let unresolvedRecords = 0;
  let missingContentHashRecords = 0;
  let schemaValidationFailures = 0;

  for (const row of rows) {
    const valid = Boolean(row.packetKey && row.sourceRef);
    if (valid) {
      normalizedRecords += 1;
    } else {
      schemaValidationFailures += 1;
      unresolvedRecords += 1;
    }
    if (row.fallbackUsed) fallbackRecords += 1;
    if (!row.contentHash || row.contentHashStatus === 'MISSING') {
      missingContentHashRecords += 1;
    }

    const table = row.sourceTable ?? 'UNKNOWN';
    const join = row.joinMethod ?? 'UNKNOWN';
    const status = row.contentHashStatus ?? 'MISSING';

    countsBySourceTable[table] = (countsBySourceTable[table] ?? 0) + 1;
    countsByJoinMethod[join] = (countsByJoinMethod[join] ?? 0) + 1;
    countsByContentHashStatus[status] = (countsByContentHashStatus[status] ?? 0) + 1;
  }

  return {
    rowCount: rows.length,
    normalizedRecords,
    fallbackRecords,
    unresolvedRecords,
    missingContentHashRecords,
    schemaValidationFailures,
    countsBySourceTable,
    countsByJoinMethod,
    countsByContentHashStatus,
  };
}
