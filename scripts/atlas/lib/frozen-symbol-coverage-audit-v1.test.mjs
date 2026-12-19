import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { auditFrozenSymbolCoverageV1 } from './frozen-symbol-coverage-audit-v1.mjs';

const hash = (b) => createHash('sha256').update(b).digest('hex');
const row = (extra = {}) => ({ schema: 'atlas.frozen-symbol-oak-row.v1', stable_symbol_id: 's',
  symbol_version_id: 'v', source_revision: 'sha256:' + 'a'.repeat(64), source_ref: 'a.ts',
  source_family: 'a', split: 'train', domain_class: 'graph', byte_start: '0', byte_end: '4', ...extra });
function audit(rows) {
  const bytes = Buffer.from(rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
  return auditFrozenSymbolCoverageV1({ schema: 'atlas.frozen-symbol-oak-corpus-manifest.v1',
    rowCount: rows.length, artifacts: { ndjsonSha256: hash(bytes) } }, bytes);
}
test('reports missing authority independently of valid spans and labels', () => {
  const r = audit([row()]);
  assert.equal(r.counts.invalidSpan, 0);
  assert.equal(r.counts.missingPacket, 1);
  assert.equal(r.counts.missingConceptEvidence, 1);
  assert.equal(r.counts.missingWorkspaceRevision, 1);
  assert.equal(r.productionAdmission, false);
});
test('detects duplicate symbol versions and invalid spans', () => {
  const r = audit([row(), row({ byte_start: null, byte_end: null })]);
  assert.equal(r.counts.duplicateSymbolVersion, 1);
  assert.equal(r.counts.invalidSpan, 1);
});
test('rejects split leakage and altered artifacts', () => {
  assert.throws(() => audit([row(), row({ split: 'eval' })]), /SPLIT_LEAKAGE/);
  assert.throws(() => auditFrozenSymbolCoverageV1({ schema: 'invalid' }, Buffer.from('x')), /DIGEST_MISMATCH/);
});
