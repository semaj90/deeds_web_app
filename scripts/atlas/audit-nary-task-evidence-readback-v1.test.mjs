import test from 'node:test';
import assert from 'node:assert/strict';
import { checkNaryTaskEvidenceRowV1, classifyTaskEvidencePredicateV1 } from './audit-nary-task-evidence-readback-v1.mjs';

const row = {
  roleCount: 4, distinctRoles: 4, relationType: 'IMPLEMENTS_TASK_EVIDENCE',
  lifecycle: 'ADMITTED', provenanceState: 'ADMITTED',
  taskExists: true, lineageExists: true, packet: 'p', chunk: 'c',
  sourceRef: 'a.ts', sourceRevision: 'sha256:abc', chunkSourceRevision: 'sha256:abc',
  evidenceRef: 'docs/reports/packet-chunk-lineage-backfill-dry-01-results.json', symbol: 'module',
  symbolVersionCount: 0, taskSourceRevision: null,
};
const member = { packetKey: 'p', chunkRowId: 'c', sourceRef: 'a.ts',
  sourceRevision: 'sha256:abc', revisionStatus: 'PROVEN' };

test('matching lineage still requires symbol and relationship review', () => {
  assert.deepEqual(checkNaryTaskEvidenceRowV1(row, [member], 'sha256:abc', 'PASS'),
    ['SYMBOL_UNRESOLVED', 'TASK_REVISION_MISSING', 'TASK_RELATION_REVIEW_REQUIRED']);
});

test('distinguishes specification from implementation and rejects contradictory admission', () => {
  assert.equal(classifyTaskEvidencePredicateV1({ sourceRef: 'spec.md', evidenceKind: 'specification', predicate: 'specifies' }), 'PROPOSAL_ONLY');
  assert.equal(classifyTaskEvidencePredicateV1({ sourceRef: 'spec.md', evidenceKind: 'implementation', predicate: 'implements' }), 'UNRESOLVED');
  assert.equal(classifyTaskEvidencePredicateV1({ sourceRef: 'test.ts', evidenceKind: 'test', predicate: 'implements' }), 'PREDICATE_MISMATCH');
  assert.ok(checkNaryTaskEvidenceRowV1({ ...row, lifecycle: 'OBSERVED' }, [member], 'sha256:abc', 'PASS').includes('LIFECYCLE_PROVENANCE_CONFLICT'));
});
test('rejects stale bytes, ambiguous membership and wrong evidence', () => {
  const issues = checkNaryTaskEvidenceRowV1({ ...row, evidenceRef: 'other' }, [member, member], 'sha256:old', 'FAIL_RECONCILIATION');
  for (const issue of ['SOURCE_BYTES_MISMATCH', 'REPORT_MEMBERSHIP_NOT_UNIQUE', 'EVIDENCE_REFERENCE_MISMATCH', 'REPORT_RECONCILIATION_UNQUALIFIED']) {
    assert.ok(issues.includes(issue));
  }
});
