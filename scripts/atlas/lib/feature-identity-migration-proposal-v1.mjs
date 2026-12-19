import { createHash } from 'node:crypto';

const tables = ['atlas_feature_concepts', 'atlas_feature_source_identities', 'atlas_feature_concept_crosswalk', 'atlas_feature_labels'];
const digest = (value) => createHash('sha256').update(value).digest('hex');

/** A review proposal only. Catalog privilege is never migration approval. */
export function proposeFeatureIdentityMigrationV1(catalog, migrationSha256, rollbackSha256) {
  const blocked = (reason) => ({ status: 'BLOCKED', reason, writesPerformed: false, migrationAuthorized: false });
  if (catalog?.scope !== 'CATALOG_READ_ONLY' || !/^18\./.test(catalog.serverVersion ?? '') || catalog.writesPerformed !== false) return blocked('CATALOG_UNQUALIFIED');
  if (!catalog.databaseIdentity?.database || !/^\d+$/.test(catalog.databaseIdentity.databaseOid ?? '') || catalog.databaseIdentity.schema !== 'public') return blocked('TARGET_DATABASE_IDENTITY_REQUIRED');
  if (![migrationSha256, rollbackSha256].every(v => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v)) || catalog.proposedMigration?.sha256 !== migrationSha256) return blocked('MIGRATION_DIGEST_MISMATCH');
  if (!Array.isArray(catalog.absentTables) || tables.some(t => !catalog.absentTables.includes(t))) return blocked('TARGET_STATE_REQUIRES_RECONCILIATION');
  const proposal = {
    schema: 'atlas.feature-identity-migration-proposal.v1', status: 'PROPOSAL_ONLY',
    serverVersion: catalog.serverVersion, databaseIdentity: catalog.databaseIdentity, migrationPath: catalog.proposedMigration.path,
    migrationSha256, rollbackSha256, createTables: tables,
    expectedPreimage: 'ALL_FOUR_TABLES_ABSENT', dataBackfill: false,
    migrationAuthorized: false, writesPerformed: false, dispatchAuthorized: false, taskCompletionAuthorized: false,
    requiredOperatorDecision: 'AUTHORIZE_EXACT_MIGRATION_AND_TARGET_AFTER_FRESH_CATALOG_READBACK',
  };
  return { ...proposal, proposalSha256: digest(JSON.stringify(proposal)) };
}
