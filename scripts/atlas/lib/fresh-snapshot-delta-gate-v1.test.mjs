import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { assessFreshSnapshotDeltaGateV1 } from './fresh-snapshot-delta-gate-v1.mjs';

const hex = (label) =>
  createHash('sha256').update(label, 'utf8').digest('hex');
const sha = (label) => `sha256:${hex(label)}`;

function makeSnapshot({ revision, sources, workspaceId = 'ws-1', repositoryRoot = 'C:/repo' }) {
  return {
    schema: 'atlas.workspace-source-snapshot-capture.v1',
    snapshotRevision: revision,
    workspaceRevision: null,
    status: 'CAPTURE_VERIFIED_REQUIRES_PROCESSING_READBACK',
    canonicalAuthority: false,
    datastoreWritesPerformed: false,
    workspaceId,
    repositoryRoot,
    policy: { include: ['**/*.ts'] },
    repositories: [{ relativePath: '.', kind: 'git' }],
    sources,
  };
}

function makeBaseFixtures() {
  const beforeRev = sha('before');
  const afterRev = sha('after');
  const beforeManifestSha = sha('before-manifest');
  const beforeSnapshot = makeSnapshot({
    revision: beforeRev,
    sources: [
      { sourceIdentityKey: 'k1', sourceRef: 'a.ts', sourceRevision: sha('a1'), contentDigest: hex('c1'), byteLength: 10 },
      { sourceIdentityKey: 'k2', sourceRef: 'b.ts', sourceRevision: sha('b1'), contentDigest: hex('c2'), byteLength: 20 },
    ],
  });
  const afterSnapshot = makeSnapshot({
    revision: afterRev,
    sources: [
      { sourceIdentityKey: 'k1', sourceRef: 'a.ts', sourceRevision: sha('a1'), contentDigest: hex('c1'), byteLength: 10 },
      { sourceIdentityKey: 'k2', sourceRef: 'b.ts', sourceRevision: sha('b2'), contentDigest: hex('c2b'), byteLength: 25 },
      { sourceIdentityKey: 'k3', sourceRef: 'c.ts', sourceRevision: sha('c1'), contentDigest: hex('c3'), byteLength: 30 },
    ],
  });
  const priorAdmissionReceipt = {
    status: 'WORKSPACE_REVISION_TOURNAMENT_ADMITTED',
    authority: true,
    snapshotRevision: beforeRev,
    manifestSha256: beforeManifestSha,
  };
  return {
    beforeRev,
    afterRev,
    beforeManifestSha,
    beforeSnapshot,
    afterSnapshot,
    priorAdmissionReceipt,
    afterReadbackValidation: { valid: true, violations: [] },
  };
}

test('passes when prior admission, manifest sha256, counts, and byte readback all match', () => {
  const f = makeBaseFixtures();
  const res = assessFreshSnapshotDeltaGateV1({
    beforeSnapshot: f.beforeSnapshot,
    afterSnapshot: f.afterSnapshot,
    beforeManifestSha256: f.beforeManifestSha,
    priorAdmissionReceipt: f.priorAdmissionReceipt,
    afterReadbackValidation: f.afterReadbackValidation,
    expectedAfterRevision: f.afterRev,
    expectedSources: 3,
    expectedAdded: 1,
    expectedModified: 1,
    expectedDeleted: 0,
  });
  assert.equal(res.status, 'READY_FOR_SEPARATE_ADMISSION_STEPS');
  assert.deepEqual(res.blockers, []);
  assert.equal(res.admissionAuthority, false);
  assert.equal(res.writesPerformed, false);
  assert.deepEqual(res.counts, { added: 1, modified: 1, deleted: 0, unchanged: 1 });
});

test('blocks when prior admission receipt is missing', () => {
  const f = makeBaseFixtures();
  const res = assessFreshSnapshotDeltaGateV1({ ...f, priorAdmissionReceipt: null });
  assert.equal(res.status, 'BLOCKED');
  assert.ok(res.blockers.includes('PRIOR_ADMISSION_RECEIPT_MISSING'));
});

test('blocks when prior admission status is not admitted', () => {
  const f = makeBaseFixtures();
  const res = assessFreshSnapshotDeltaGateV1({
    ...f,
    priorAdmissionReceipt: { ...f.priorAdmissionReceipt, status: 'BLOCKED' },
  });
  assert.equal(res.status, 'BLOCKED');
  assert.ok(res.blockers.includes('PRIOR_ADMISSION_NOT_ADMITTED'));
});

test('blocks when prior admission authority is false', () => {
  const f = makeBaseFixtures();
  const res = assessFreshSnapshotDeltaGateV1({
    ...f,
    priorAdmissionReceipt: { ...f.priorAdmissionReceipt, authority: false },
  });
  assert.equal(res.status, 'BLOCKED');
  assert.ok(res.blockers.includes('PRIOR_ADMISSION_AUTHORITY_FALSE'));
});

test('blocks when prior admission snapshotRevision mismatches beforeSnapshot', () => {
  const f = makeBaseFixtures();
  const res = assessFreshSnapshotDeltaGateV1({
    ...f,
    priorAdmissionReceipt: { ...f.priorAdmissionReceipt, snapshotRevision: sha('other') },
  });
  assert.equal(res.status, 'BLOCKED');
  assert.ok(res.blockers.includes('PRIOR_ADMISSION_SNAPSHOT_MISMATCH'));
});

test('blocks when before manifest SHA-256 mismatches prior admission', () => {
  const f = makeBaseFixtures();
  const res = assessFreshSnapshotDeltaGateV1({
    ...f,
    beforeManifestSha256: sha('wrong-manifest'),
  });
  assert.equal(res.status, 'BLOCKED');
  assert.ok(res.blockers.includes('BEFORE_MANIFEST_SHA256_MISMATCH'));
});

test('blocks if new capture hash is substituted into prior admission receipt', () => {
  const f = makeBaseFixtures();
  const res = assessFreshSnapshotDeltaGateV1({
    ...f,
    expectedAfterRevision: f.afterRev,
    priorAdmissionReceipt: { ...f.priorAdmissionReceipt, snapshotRevision: f.afterRev },
  });
  assert.equal(res.status, 'BLOCKED');
  assert.ok(res.blockers.includes('PRIOR_ADMISSION_REUSED_NEW_CAPTURE_HASH'));
});

test('blocks when expectedAfterRevision mismatches afterSnapshot', () => {
  const f = makeBaseFixtures();
  const res = assessFreshSnapshotDeltaGateV1({
    ...f,
    expectedAfterRevision: sha('different-after'),
  });
  assert.equal(res.status, 'BLOCKED');
  assert.ok(res.blockers.includes('AFTER_SNAPSHOT_REVISION_MISMATCH'));
});

test('blocks when expectedSources mismatches afterSnapshot length', () => {
  const f = makeBaseFixtures();
  const res = assessFreshSnapshotDeltaGateV1({ ...f, expectedSources: 99 });
  assert.equal(res.status, 'BLOCKED');
  assert.ok(res.blockers.includes('AFTER_SOURCE_COUNT_MISMATCH'));
});

test('blocks when independent source-byte readback fails', () => {
  const f = makeBaseFixtures();
  const res = assessFreshSnapshotDeltaGateV1({
    ...f,
    afterReadbackValidation: { valid: false, violations: ['SOURCE_REVISION_MISMATCH'] },
  });
  assert.equal(res.status, 'BLOCKED');
  assert.ok(res.blockers.includes('AFTER_BYTE_READBACK_FAILED'));
});

test('blocks when expected delta counts mismatch observed counts', () => {
  const f = makeBaseFixtures();
  const res = assessFreshSnapshotDeltaGateV1({
    ...f,
    expectedAdded: 0,
    expectedModified: 1,
    expectedDeleted: 1,
  });
  assert.equal(res.status, 'BLOCKED');
  assert.ok(res.blockers.includes('EXPECTED_ADDED_MISMATCH'));
  assert.ok(res.blockers.includes('EXPECTED_DELETED_MISMATCH'));
});
