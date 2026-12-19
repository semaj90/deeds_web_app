import test from 'node:test';
import assert from 'node:assert/strict';
import { proposeFeatureIdentityMigrationV1 } from './feature-identity-migration-proposal-v1.mjs';
const names = ['atlas_feature_concepts', 'atlas_feature_source_identities', 'atlas_feature_concept_crosswalk', 'atlas_feature_labels'];
const catalog = { scope: 'CATALOG_READ_ONLY', serverVersion: '18.4', databaseIdentity: { database: 'fixture', databaseOid: '123', schema: 'public' }, absentTables: names, writesPerformed: false, proposedMigration: { path: 'migration.sql', sha256: 'a'.repeat(64) } };
test('scoped proposal never grants authority and rejects drift', () => {
  const proposal = proposeFeatureIdentityMigrationV1(catalog, 'a'.repeat(64), 'b'.repeat(64));
  assert.equal(proposal.status, 'PROPOSAL_ONLY');
  assert.equal(proposal.migrationAuthorized, false);
  assert.equal(proposal.createTables.length, 4);
  assert.equal(proposeFeatureIdentityMigrationV1(catalog, 'c'.repeat(64), 'b'.repeat(64)).reason, 'MIGRATION_DIGEST_MISMATCH');
  assert.equal(proposeFeatureIdentityMigrationV1({ ...catalog, absentTables: names.slice(1) }, 'a'.repeat(64), 'b'.repeat(64)).reason, 'TARGET_STATE_REQUIRES_RECONCILIATION');
});
