import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { sealReadbackFromReceiptV1 } from './workspace-snapshot-capture-v1.mts';
import {
  buildWorkspaceAdmissionModeFieldsV1,
  resolveCurrentWorkspaceFrameV1,
  resolveHistoricalWorkspaceFrameV1,
} from './current-workspace-frame-selector-v1.mjs';

const SNAP = `sha256:${'a'.repeat(64)}`;
const WS = `sha256:${'b'.repeat(64)}`;
const LIVE = `sha256:${'c'.repeat(64)}`;
const digest = (value: string | Buffer) => `sha256:${createHash('sha256').update(value).digest('hex')}`;
const goodReceipt = { snapshotRevision: SNAP, status: 'RESEAL_READBACK_PROVEN', readbackStatus: 'SNAPSHOT_BYTES_READBACK_PROVEN', totalViolations: 0, sourceCount: 2, exactMatches: 2 };
const snapshotOf = () => ({ snapshotRevision: SNAP, sources: [{}, {}] });

test('seal-time readback adapter accepts only a clean, matching, digest-bound receipt', () => {
  const ok = sealReadbackFromReceiptV1(goodReceipt, snapshotOf(), digest('r'));
  assert.equal(ok.status, 'SNAPSHOT_BYTES_READBACK_PROVEN');
  assert.deepEqual(ok.violations, []);
  assert.equal(ok.readbackSource, 'SEAL_TIME_RECEIPT');
  for (const [receipt, snapshot, receiptDigest] of [
    [{ ...goodReceipt, snapshotRevision: `sha256:${'f'.repeat(64)}` }, snapshotOf(), digest('r')],
    [{ ...goodReceipt, totalViolations: 1 }, snapshotOf(), digest('r')],
    [{ ...goodReceipt, exactMatches: 1 }, snapshotOf(), digest('r')],
    [{ ...goodReceipt, status: 'RESEAL_READBACK_BLOCKED' }, snapshotOf(), digest('r')],
    [goodReceipt, { ...snapshotOf(), sources: [{}] }, digest('r')],
    [goodReceipt, snapshotOf(), null],
    [null, snapshotOf(), digest('r')],
  ] as const) {
    const bad = sealReadbackFromReceiptV1(receipt as any, snapshot as any, receiptDigest as any);
    assert.equal(bad.status, 'SEAL_READBACK_RECEIPT_MISMATCH');
  }
});

test('admission-mode contract binds prior snapshots and preserves legacy/current semantics', () => {
  const manifestSha256 = digest('manifest');
  const validationReceiptSha256 = digest('validation');
  const prior = buildWorkspaceAdmissionModeFieldsV1({
    admissionMode: 'PRIOR_IMMUTABLE_SNAPSHOT',
    supersededByWorkspaceRevision: LIVE,
    manifestSha256,
    validationReceiptSha256,
  });
  assert.equal(prior.valid, true);
  assert.deepEqual(prior.fields, {
    admissionMode: 'PRIOR_IMMUTABLE_SNAPSHOT',
    currentAtAdmission: false,
    supersededByWorkspaceRevision: LIVE,
    manifestSha256,
    validationReceiptSha256,
  });
  assert.equal(buildWorkspaceAdmissionModeFieldsV1({ admissionMode: 'PRIOR_IMMUTABLE_SNAPSHOT' }).valid, false);
  assert.equal(buildWorkspaceAdmissionModeFieldsV1({ admissionMode: 'UNKNOWN' }).valid, false);
  assert.deepEqual(buildWorkspaceAdmissionModeFieldsV1().fields, {
    admissionMode: null,
    currentAtAdmission: null,
    supersededByWorkspaceRevision: null,
    manifestSha256: null,
    validationReceiptSha256: null,
  });
  assert.equal(buildWorkspaceAdmissionModeFieldsV1({ admissionMode: 'CURRENT_WORKSPACE', manifestSha256, validationReceiptSha256 }).fields?.currentAtAdmission, true);

  const root = path.resolve(import.meta.dirname, '../../..');
  const writer = readFileSync(path.join(root, 'scripts/atlas/admit-workspace-revision-tournament-v1.mts'), 'utf8');
  assert.match(writer, /buildWorkspaceAdmissionModeFieldsV1/);
  assert.match(writer, /\.\.\.admissionModeContract\.fields/);
});

test('prior exact-snapshot resolver verifies receipt bytes and refuses current-frame use', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'wsr08-prior-'));
  try {
    const reports = path.join(root, 'docs', 'reports');
    mkdirSync(reports, { recursive: true });
    const manifestBytes = JSON.stringify({ snapshotRevision: SNAP, sources: [] });
    const validationReceiptBytes = JSON.stringify(goodReceipt);
    const admission = {
      status: 'WORKSPACE_REVISION_TOURNAMENT_ADMITTED',
      authority: true,
      workspaceRevision: WS,
      snapshotRevision: SNAP,
      admissionMode: 'PRIOR_IMMUTABLE_SNAPSHOT',
      currentAtAdmission: false,
      supersededByWorkspaceRevision: LIVE,
      manifestSha256: digest(manifestBytes),
      validationReceiptSha256: digest(validationReceiptBytes),
    };
    writeFileSync(path.join(reports, 'workspace-revision-tournament-admission-v1.json'), JSON.stringify(admission));
    const current = resolveCurrentWorkspaceFrameV1({ root, argv: [], env: {} });
    assert.equal(current.status, 'CURRENT_WORKSPACE_FRAME_BLOCKED');
    assert.ok(current.blockers.includes('PRIOR_IMMUTABLE_SNAPSHOT_NOT_CURRENT_WORKSPACE'));

    const historical = resolveHistoricalWorkspaceFrameV1({ root, argv: [], env: {}, manifestBytes, validationReceiptBytes });
    assert.equal(historical.status, 'HISTORICAL_EXACT_SNAPSHOT_SELECTED');
    assert.equal(historical.state.admitted, true);
    assert.equal(historical.state.snapshotValid, true);
    assert.equal(historical.canonicalAuthority, false);
    assert.equal(historical.promotionEligible, false);
    assert.equal(historical.writesPerformed, false);

    const tampered = resolveHistoricalWorkspaceFrameV1({ root, argv: [], env: {}, manifestBytes, validationReceiptBytes: 'tampered' });
    assert.equal(tampered.status, 'HISTORICAL_EXACT_SNAPSHOT_BLOCKED');
    assert.ok(tampered.blockers.includes('HISTORICAL_READBACK_DIGEST_MISMATCH'));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
