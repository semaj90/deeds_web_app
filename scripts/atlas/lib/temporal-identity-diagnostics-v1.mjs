import { createHash } from 'node:crypto';

const typeOf = value => value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
const fingerprint = value => value == null ? null : createHash('sha256').update(JSON.stringify(value)).digest('hex');

// The OpenCode logger hashes this insertion order before writing JSONB.
// A matching digest proves the diagnostic payload recipe only.
export function inspectOpenCodeDiagnosticReceiptV1(row) {
  const keys = ['likely_cause', 'evidence', 'patch_targets', 'safe_next_command', 'smoke_command', 'report_path'];
  const payload = row.event_json;
  if (row.producer_revision !== 'atlas.opencode-logger.v1' || !payload ||
      typeof payload !== 'object' || Array.isArray(payload) ||
      Object.keys(payload).length !== keys.length || keys.some(key => !Object.hasOwn(payload, key))) {
    return { disposition: 'ORIGINAL_PROVENANCE_REVIEW', diagnosticChecksumMatches: false, trainingEligible: false };
  }
  const ordered = Object.fromEntries(keys.map(key => [key, payload[key]]));
  const matches = /^[a-f0-9]{64}$/.test(row.event_checksum ?? '') &&
    fingerprint(ordered) === row.event_checksum;
  return { disposition: matches ? 'LEGACY_DIAGNOSTIC_CHECKSUM_VERIFIED' : 'ORIGINAL_PROVENANCE_REVIEW',
    diagnosticChecksumMatches: matches, trainingEligible: false };
}

// Diagnostic fingerprints establish equality only. They do not authenticate a historical event.
export function inspectTemporalIdentityFieldsV1(row) {
  const payload = row.event_json && typeof row.event_json === 'object' && !Array.isArray(row.event_json)
    ? row.event_json : {};
  const fields = ['event_id', 'event_checksum', 'ledger_sequence'].map(field => {
    const column = row[field], value = payload[field];
    const status = value === undefined ? 'PAYLOAD_MISSING'
      : column == null ? 'COLUMN_MISSING'
      : typeOf(column) !== typeOf(value) ? 'TYPE_MISMATCH'
      : column !== value ? 'VALUE_MISMATCH' : 'MATCH';
    return { field, columnType: typeOf(column), payloadType: typeOf(value), status,
      columnFingerprint: fingerprint(column), payloadFingerprint: fingerprint(value) };
  });
  return { ledgerSequence: row.ledger_sequence, fields,
    disposition: fields.every(f => f.status === 'MATCH') ? 'IDENTITY_FIELDS_MATCH'
      : 'REVIEW_ORIGINAL_PROVENANCE', trainingEligible: false };
}

/** A verified legacy diagnostic is still missing the event envelope. */
export function classifyTemporalRecoveryV1(row) {
  const identity = inspectTemporalIdentityFieldsV1(row);
  const legacy = inspectOpenCodeDiagnosticReceiptV1(row);
  const missing = identity.fields.filter(field => field.status === 'PAYLOAD_MISSING').map(field => field.field);
  if (legacy.diagnosticChecksumMatches && missing.length) {
    return { disposition: 'LEGACY_DIAGNOSTIC_ONLY', missingFields: missing,
      nextAction: 'RECOVER_ORIGINAL_EVENT_PROVENANCE', trainingEligible: false };
  }
  return { disposition: identity.disposition === 'IDENTITY_FIELDS_MATCH' ? 'IDENTITY_REQUIRES_SCHEMA_VERIFICATION' : 'REVIEW_ORIGINAL_PROVENANCE',
    missingFields: missing, nextAction: 'VERIFY_ORIGINAL_EVENT_AND_OUTCOME', trainingEligible: false };
}
