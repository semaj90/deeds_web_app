import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateB4ReadinessV1 } from './audit-b4-live-replay-readiness-v1.mjs';

const WS_ID = '625743d2-092b-4fa8-abe0-9dc094920c80';
const WS_REV = 'sha256:e0a457ea9e994f9da90cd366d2caee8bdc4cd0558f42e27ef989ef4a839c15a8';
const SNAP_REV = 'sha256:d48819fee3d2496188bbe2c5347dcdedfffa5412a0e2cbd8b7df9f3092ec5235';

function baseSnapshot() {
  return {
    services: [
      { name: 'ornith_llama_8090', ok: true },
      { name: 'eg2_cpu_onnx_8094', ok: true },
    ],
    workspaceHead: { workspace_id: WS_ID, base_snapshot_revision: SNAP_REV },
    admissionReceipt: { authority: true, workspaceId: WS_ID, workspaceRevision: WS_REV, snapshotRevision: SNAP_REV },
    grants: { activeForAdmittedRevision: 1 },
    tableCounts: { code_relations_v1: 120 },
    env: {
      ATLAS_ADMITTED_WORKSPACE_REVISION: WS_REV,
      ATLAS_ACE_PERSIST_MANIFEST_READBACK: 'true',
    },
  };
}

test('evaluateB4ReadinessV1 reports READY when every gate passes and never claims authority or writes', () => {
  const res = evaluateB4ReadinessV1(baseSnapshot());
  assert.equal(res.ready, true);
  assert.equal(res.status, 'READY_FOR_BOUNDED_REPLAY');
  assert.equal(res.blockers.length, 0);
  assert.equal(res.canonicalAuthority, false);
  assert.equal(res.writesPerformed, false);
  assert.equal(res.proposalOnly, true);
  assert.ok(res.operatorProposals.grantSqlProposal.includes('ROLLBACK;'));
});

test('evaluateB4ReadinessV1 surfaces every distinct blocker when gates fail', () => {
  const snap = baseSnapshot();
  snap.services[1].ok = false;
  snap.workspaceHead.base_snapshot_revision = 'sha256:0000';
  snap.grants.activeForAdmittedRevision = 0;
  snap.tableCounts.code_relations_v1 = 0;
  snap.env.ATLAS_ACE_PERSIST_MANIFEST_READBACK = 'false';

  const res = evaluateB4ReadinessV1(snap);
  assert.equal(res.ready, false);
  assert.equal(res.status, 'BLOCKED_ON_OPERATOR_GATES');
  assert.deepEqual(
    res.blockers.map((b) => b.code),
    [
      'BACKEND_SERVICE_DOWN',
      'WORKSPACE_HEAD_RECEIPT_MISMATCH',
      'ACTIVE_GRANT_MISSING_FOR_ADMITTED_REVISION',
      'CODE_RELATIONS_EMPTY',
      'RUNTIME_ENV_FLAGS_UNSET',
    ],
  );
});
