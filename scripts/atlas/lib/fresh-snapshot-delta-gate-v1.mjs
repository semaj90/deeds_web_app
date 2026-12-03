/**
 * Pure read-only assessment helper for fresh Graphify snapshot capture preflight (v1).
 *
 * Status: PROPOSAL_ONLY, NOT an admitted workspace revision, no database/cache/graph/GPU writes.
 * Composes `compareVerifiedWorkspaceSnapshotsV1` (from `./workspace-snapshot-delta-v1.mjs`)
 * without duplicating Graphify admission, source registries, or packet builders.
 */
import { compareVerifiedWorkspaceSnapshotsV1 } from './workspace-snapshot-delta-v1.mjs';

export const FRESH_SNAPSHOT_DELTA_GATE_SCHEMA_V1 =
  'atlas.fresh-snapshot-delta-gate.v1';

/**
 * Assesses whether a new snapshot capture + historical admission receipt + independent
 * source-byte readback satisfies all read-only preflight invariants.
 *
 * Fail-closed: any missing/mismatched revision, manifest SHA-256, delta count, or
 * readback violation returns `status: 'BLOCKED'` and `admissionAuthority: false`.
 */
export function assessFreshSnapshotDeltaGateV1({
  beforeSnapshot,
  afterSnapshot,
  beforeManifestSha256,
  priorAdmissionReceipt,
  afterReadbackValidation,
  expectedAfterRevision,
  expectedSources,
  expectedAdded,
  expectedModified,
  expectedDeleted,
}) {
  const blockers = [];

  if (!priorAdmissionReceipt || typeof priorAdmissionReceipt !== 'object') {
    blockers.push('PRIOR_ADMISSION_RECEIPT_MISSING');
  } else {
    if (priorAdmissionReceipt.status !== 'WORKSPACE_REVISION_TOURNAMENT_ADMITTED') {
      blockers.push('PRIOR_ADMISSION_NOT_ADMITTED');
    }
    if (priorAdmissionReceipt.authority !== true) {
      blockers.push('PRIOR_ADMISSION_AUTHORITY_FALSE');
    }
    if (
      !beforeSnapshot ||
      priorAdmissionReceipt.snapshotRevision !== beforeSnapshot.snapshotRevision
    ) {
      blockers.push('PRIOR_ADMISSION_SNAPSHOT_MISMATCH');
    }
    if (
      !beforeManifestSha256 ||
      priorAdmissionReceipt.manifestSha256 !== beforeManifestSha256
    ) {
      blockers.push('BEFORE_MANIFEST_SHA256_MISMATCH');
    }
    if (
      expectedAfterRevision &&
      priorAdmissionReceipt.snapshotRevision === expectedAfterRevision
    ) {
      blockers.push('PRIOR_ADMISSION_REUSED_NEW_CAPTURE_HASH');
    }
  }

  if (!afterSnapshot || typeof afterSnapshot !== 'object') {
    blockers.push('AFTER_SNAPSHOT_MISSING');
  } else {
    if (
      expectedAfterRevision &&
      afterSnapshot.snapshotRevision !== expectedAfterRevision
    ) {
      blockers.push('AFTER_SNAPSHOT_REVISION_MISMATCH');
    }
    if (
      Number.isInteger(expectedSources) &&
      (!Array.isArray(afterSnapshot.sources) ||
        afterSnapshot.sources.length !== expectedSources)
    ) {
      blockers.push('AFTER_SOURCE_COUNT_MISMATCH');
    }
  }

  const readbackOk = Boolean(
    afterReadbackValidation &&
      (afterReadbackValidation.valid === true ||
        afterReadbackValidation.status === 'SNAPSHOT_BYTES_READBACK_PROVEN') &&
      (!Array.isArray(afterReadbackValidation.violations) ||
        afterReadbackValidation.violations.length === 0),
  );
  if (!readbackOk) {
    blockers.push('AFTER_BYTE_READBACK_FAILED');
  }

  const delta = compareVerifiedWorkspaceSnapshotsV1(beforeSnapshot, afterSnapshot);
  if (delta.status !== 'SNAPSHOT_DELTA_VERIFIED_NOT_ADMITTED') {
    blockers.push(`DELTA_BLOCKED:${delta.reason ?? delta.status}`);
  }

  const counts = { added: 0, modified: 0, deleted: 0, unchanged: 0 };
  if (Array.isArray(delta.changes)) {
    for (const change of delta.changes) {
      if (change.operation === 'ADD') counts.added += 1;
      else if (change.operation === 'MODIFY') counts.modified += 1;
      else if (change.operation === 'DELETE') counts.deleted += 1;
    }
  }
  const beforeCount = Array.isArray(beforeSnapshot?.sources)
    ? beforeSnapshot.sources.length
    : 0;
  counts.unchanged = Math.max(0, beforeCount - counts.modified - counts.deleted);

  if (Number.isInteger(expectedAdded) && counts.added !== expectedAdded) {
    blockers.push('EXPECTED_ADDED_MISMATCH');
  }
  if (Number.isInteger(expectedModified) && counts.modified !== expectedModified) {
    blockers.push('EXPECTED_MODIFIED_MISMATCH');
  }
  if (Number.isInteger(expectedDeleted) && counts.deleted !== expectedDeleted) {
    blockers.push('EXPECTED_DELETED_MISMATCH');
  }

  return {
    schema: FRESH_SNAPSHOT_DELTA_GATE_SCHEMA_V1,
    mode: 'PROPOSAL_ONLY',
    status: blockers.length === 0 ? 'READY_FOR_SEPARATE_ADMISSION_STEPS' : 'BLOCKED',
    admissionAuthority: false,
    canonicalAuthority: false,
    writesPerformed: false,
    datastoreWritesPerformed: false,
    beforeSnapshotRevision: beforeSnapshot?.snapshotRevision ?? null,
    afterSnapshotRevision: afterSnapshot?.snapshotRevision ?? null,
    beforeManifestSha256: beforeManifestSha256 ?? null,
    afterSourceCount: Array.isArray(afterSnapshot?.sources)
      ? afterSnapshot.sources.length
      : 0,
    counts,
    readbackValid: readbackOk,
    readbackViolations: afterReadbackValidation?.violations ?? [],
    blockers,
  };
}
