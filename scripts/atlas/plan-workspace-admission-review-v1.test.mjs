import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { planWorkspaceAdmissionReviewV1 } from './plan-workspace-admission-review-v1.mjs';

const sha = b => 'sha256:' + createHash('sha256').update(b).digest('hex');
function fixture() {
  const snapshot = { snapshotRevision: 'sha256:' + 'a'.repeat(64), sources: [{}] };
  const manifestBytes = Buffer.from(JSON.stringify(snapshot));
  const revision = 'sha256:' + 'b'.repeat(64);
  const p = { schema: 'atlas.workspace-revision-tournament-source-authority.v1',
    status: 'CANDIDATE_READY_FOR_EXPLICIT_TOURNAMENT_ADMISSION', authority: false,
    workspaceRevision: null, workspaceRevisionCandidate: revision, approvalRequired: true,
    writesPerformed: false, datastoreWritesPerformed: false, manifestSha256: sha(manifestBytes),
    snapshotRevision: snapshot.snapshotRevision, snapshotSourceCount: 1, sourceCount: 1,
    sourceSelectionChecksum: revision, sourceInventoryChecksum: revision, checks: { valid: true } };
  const selection = { status: 'SOURCE_SELECTION_PLAN_READY_NOT_ADMITTED', workspaceRevisionCandidate: revision,
    snapshotRevision: p.snapshotRevision, sourceSelectionChecksum: revision, sourceInventoryChecksum: revision, bindings: [{}] };
  const freshness = { workspaceRevisionCandidate: revision, snapshotRevision: p.snapshotRevision,
    preflightSha256: p.manifestSha256, status: 'SNAPSHOT_BYTES_READBACK_PROVEN', sourceCount: 1,
    exactMatches: 1, violationDetailCount: 0 };
  return { preflightBytes: Buffer.from(JSON.stringify(p)), selectionBytes: Buffer.from(JSON.stringify(selection)),
    manifestBytes, freshnessBytes: Buffer.from(JSON.stringify(freshness)), validationPath: 'preflight',
    selectionPath: 'selection', freshnessPath: 'freshness', freshness };
}
test('review request never grants execution or write authority', () => {
  const result = planWorkspaceAdmissionReviewV1(fixture());
  assert.equal(result.status, 'OPERATOR_REVIEW_REQUIRED');
  assert.equal(result.graphifyExecutionAuthorized, false);
  assert.equal(result.projectionWritesAuthorized, false);
  assert.equal(result.canonicalWritesAuthorized, false);
});
test('changed source bytes require recapture and substituted manifests fail', () => {
  const input = fixture();
  input.freshness.status = 'SNAPSHOT_READBACK_BLOCKED';
  input.freshness.exactMatches = 0;
  input.freshness.violationDetailCount = 1;
  input.freshnessBytes = Buffer.from(JSON.stringify(input.freshness));
  assert.equal(planWorkspaceAdmissionReviewV1(input).status, 'STALE_SNAPSHOT_RECAPTURE_REQUIRED');
  assert.throws(() => planWorkspaceAdmissionReviewV1({ ...input, manifestBytes: Buffer.from('{}') }), /BINDING_MISMATCH/);
});
test('scratch snapshot can request seal review but cannot authorize admission', () => {
  const input = fixture();
  const p = JSON.parse(input.preflightBytes);
  p.status = 'CANDIDATE_ADMISSION_PREFLIGHT_BLOCKED';
  p.firstBlockingInvariant = 'canonicalWorkspaceSnapshotBinding';
  p.canonicalSnapshotBinding = { reason: 'SNAPSHOT_MANIFEST_NOT_IN_CANONICAL_ADMISSION_STORE' };
  p.checks = { snapshotReadback: true, canonicalWorkspaceSnapshotBinding: false };
  input.preflightBytes = Buffer.from(JSON.stringify(p));
  const result = planWorkspaceAdmissionReviewV1(input);
  assert.equal(result.status, 'SNAPSHOT_SEAL_REVIEW_REQUIRED');
  assert.equal(result.canonicalWritesAuthorized, false);
  p.checks.snapshotReadback = false;
  assert.throws(() => planWorkspaceAdmissionReviewV1({ ...input, preflightBytes: Buffer.from(JSON.stringify(p)) }), /BINDING_MISMATCH/);
});
