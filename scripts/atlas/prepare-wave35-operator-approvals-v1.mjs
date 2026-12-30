import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const artifact = path => ({ path, sha256: sha(readFileSync(path)) });
const readJson = path => JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));
const [
  catalogPath = '.tmp/review/wave35-pg18-catalog-bounded-readonly-v1.json',
  casPath = '.tmp/review/wave48-exact-lineage-canaries-admitted-v8.json',
  receiptOwnerPath = '.tmp/review/wave35-persist03-source-receipt-owner-audit-20261229-v1.json',
] = process.argv.slice(2);
const catalog = readJson(catalogPath);
const cas = readJson(casPath);
const receiptOwner = readJson(receiptOwnerPath);
const table = 'atlas_observation_feature_rows';
const queryFields = {
  query_sha256: 'text',
  query_vector_sha256: 'text',
  feature_abi_revision: 'text',
  feature_mask_u16: 'int4',
  ordinal_epoch: 'text',
  ordinal_map_sha256: 'text',
  feature_values: 'jsonb',
  feature_provenance: 'jsonb',
};
const identityFields = ['row_ordinal', 'row_identity_checksum'];
if (catalog.mode !== 'READ_ONLY' || catalog.writesPerformed !== false ||
    !catalog.tables.includes(table) || cas.mode !== 'PROPOSAL_ONLY' ||
    cas.writesPerformed !== false || receiptOwner.writesPerformed !== false) {
  throw new Error('WAVE35_APPROVAL_EVIDENCE_SCOPE_INVALID');
}
const columns = new Map(catalog.columns.filter(row => row.table_name === table)
  .map(row => [row.column_name, row.udt_name]));
const constraints = new Set(catalog.constraints.filter(row => row.table_name === table).map(row => row.conname));
const missingQueryFields = Object.keys(queryFields).filter(column => !columns.has(column));
const incompatibleQueryFields = Object.entries(queryFields)
  .filter(([column, expected]) => columns.has(column) && columns.get(column) !== expected)
  .map(([column, expected]) => ({ column, expected, observed: columns.get(column) }));
const querySchemaPresent = missingQueryFields.length === 0 && incompatibleQueryFields.length === 0 &&
  constraints.has('atlas_observation_query_features_v1_check');
const missingIdentityFields = identityFields.filter(column => !columns.has(column));
const identityMigrationApplicable = querySchemaPresent && missingIdentityFields.length === identityFields.length &&
  !constraints.has('atlas_observation_feature_rows_row_ordinal_uint32') &&
  !constraints.has('atlas_observation_feature_rows_row_identity_checksum_len');
const report = {
  schema: 'atlas.wave35.operator-approval-requests.v2',
  status: 'REQUESTS_ONLY', authorized: false, writesPerformed: false,
  requests: [
    { operation: 'QUERY_FEATURE_SCHEMA_MIGRATION',
      status: querySchemaPresent ? 'PRESENT_AT_CATALOG_READBACK' : 'BLOCKED_SCHEMA_RECONCILIATION',
      owner: 'public.' + table,
      catalog: artifact(catalogPath),
      capturedAtUtc: catalog.capturedAtUtc,
      missingFields: missingQueryFields,
      incompatibleFields: incompatibleQueryFields,
      applyEligible: false },
    { operation: 'ORF_ROW_IDENTITY_SCHEMA_MIGRATION',
      task: 'PERSIST-03',
      status: identityMigrationApplicable ? 'PROPOSAL_REVIEW' : 'BLOCKED_SCHEMA_RECONCILIATION',
      owner: 'public.' + table,
      up: artifact('sveltekit-frontend/drizzle/manual/20261229_atlas_observation_row_identity_v1_PROPOSAL.sql'),
      down: artifact('sveltekit-frontend/drizzle/manual/20261229_atlas_observation_row_identity_v1_PROPOSAL.rollback.sql'),
      dependsOn: '20261222_atlas_observation_query_features_v1.sql',
      catalog: artifact(catalogPath),
      sourceReceiptOwnerAudit: artifact(receiptOwnerPath),
      missingFields: missingIdentityFields,
      verifierWiredAtReadback: receiptOwner.verifierWired === true,
      applyEligible: false,
      preconditions: ['Refresh the live catalog and migration registry', 'Wire and independently verify the source-version receipt owner',
        'Obtain separate approval before applying DDL or writing any feature row'],
      rollback: 'Rollback refuses while either identity column contains a value' },
    { operation: 'LINEAGE_CAS', status: cas.proposals.length === 8 ? 'PENDING_INDEPENDENT_READBACK' : 'BLOCKED',
      artifact: artifact(casPath),
      workspaceRevision: cas.workspace,
      proposedRows: cas.proposals.length, requiredRows: 8,
      scopedDispositions: cas.dispositions ?? null,
      applyEligible: false,
      preconditions: ['Verify exact source bytes and canonical producer checksum', 'Review expected old and new identity sets',
        'Obtain separate authorization for scoped transaction and independent readback'],
      rollback: 'Prepare identity-set-specific rollback with canonical producer and trigger review before authorization' },
    { operation: 'CANONICAL_FEATURE_OR_PROJECTION_WRITES', status: 'BLOCKED',
      preconditions: ['Qualify query, source, workspace, representation, ordinal and producer receipts',
        'Review scoped payload and rollback before separate approval'] },
    { operation: 'REVIEWED_CORPUS_AND_TRAINING', status: 'BLOCKED',
      preconditions: ['Obtain independently reviewed labels and leakage-free held-out evaluation',
        'Approve training separately from corpus preparation'] },
  ],
  canonicalAuthority: false, productionAdmission: false, trainingEligible: false,
};
console.log(JSON.stringify(report, null, 2));
