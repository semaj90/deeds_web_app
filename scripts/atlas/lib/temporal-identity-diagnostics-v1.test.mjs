import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectTemporalIdentityFieldsV1, inspectOpenCodeDiagnosticReceiptV1, classifyTemporalRecoveryV1 } from './temporal-identity-diagnostics-v1.mjs';

test('legacy diagnostics cannot become training events through checksum verification', () => {
  const payload = { likely_cause: 'cause', evidence: [], patch_targets: [], safe_next_command: 'status',
    smoke_command: 'test', report_path: 'report' };
  const row = { event_json: payload, producer_revision: 'atlas.opencode-logger.v1',
    event_id: 'stored-id', ledger_sequence: '1',
    event_checksum: createHash('sha256').update(JSON.stringify(payload)).digest('hex') };
  const result = classifyTemporalRecoveryV1(row);
  assert.equal(result.disposition, 'LEGACY_DIAGNOSTIC_ONLY');
  assert.deepEqual(result.missingFields, ['event_id', 'event_checksum', 'ledger_sequence']);
  assert.equal(result.trainingEligible, false);
  assert.equal(classifyTemporalRecoveryV1({ ...row, event_checksum: '0'.repeat(64) }).disposition, 'REVIEW_ORIGINAL_PROVENANCE');
});
import { createHash } from 'node:crypto';

test('missing historical identity remains unqualified and values are redacted', () => {
  const result = inspectTemporalIdentityFieldsV1({ event_id: 'secret-id', event_checksum: 'secret-checksum', ledger_sequence: 1, event_json: {} });
  assert.equal(result.fields[0].status, 'PAYLOAD_MISSING');
  assert.equal(result.disposition, 'REVIEW_ORIGINAL_PROVENANCE');
  assert.ok(!JSON.stringify(result).includes('secret-id'));
});

test('legacy diagnostic checksum is verified in writer order without admitting training', () => {
  const payload = { likely_cause: 'fixture', evidence: ['a'], patch_targets: ['b'],
    safe_next_command: 'check', smoke_command: 'test', report_path: null };
  const checksum = createHash('sha256').update(JSON.stringify(payload)).digest('hex');
  const row = { producer_revision: 'atlas.opencode-logger.v1', event_checksum: checksum,
    event_json: Object.fromEntries(Object.entries(payload).reverse()) };
  assert.equal(inspectOpenCodeDiagnosticReceiptV1(row).diagnosticChecksumMatches, true);
  assert.equal(inspectOpenCodeDiagnosticReceiptV1(row).trainingEligible, false);
  assert.equal(inspectOpenCodeDiagnosticReceiptV1({ ...row, producer_revision: 'other' }).diagnosticChecksumMatches, false);
  assert.equal(inspectOpenCodeDiagnosticReceiptV1({ ...row, event_json: { ...payload, likely_cause: 'changed' } }).diagnosticChecksumMatches, false);
});
test('distinguishes types, values and matches', () => {
  const result = inspectTemporalIdentityFieldsV1({ event_id: 'a', event_checksum: 'b', ledger_sequence: 1,
    event_json: { event_id: 'a', event_checksum: 'c', ledger_sequence: '1' } });
  assert.deepEqual(result.fields.map(f => f.status), ['MATCH', 'VALUE_MISMATCH', 'TYPE_MISMATCH']);
});
