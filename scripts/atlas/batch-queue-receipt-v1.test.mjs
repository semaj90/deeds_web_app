// Run: node --test scripts/atlas/batch-queue-receipt-v1.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildTaskPacketPreview, runBoundedPool } from './batch-queue-receipt-v1.mjs';

const good = {
  taskKey: 'demo-change:12',
  change: 'demo-change',
  source: 'openspec/changes/demo-change/tasks.md',
  line: 12,
  blockHash: 'sha256:' + 'a'.repeat(64),
  lane: 'GENERAL',
};

test('builds a preview packet with exact task identity and no authority', () => {
  const r = buildTaskPacketPreview(good);
  assert.equal(r.ok, true);
  assert.equal(r.packet.mode, 'PREVIEW_ONLY');
  assert.equal(r.packet.canonicalAuthority, false);
  assert.equal(r.packet.dispatchable, false);
  assert.equal(r.packet.keyValuePairs.task_id, 'demo-change:12');
  assert.match(r.packet.checksum, /^sha256:[0-9a-f]{64}$/);
});

test('fails closed when task_id is missing; never invents one', () => {
  const r = buildTaskPacketPreview({ ...good, taskKey: '' });
  assert.deepEqual(r, { ok: false, error: 'TASK_ID_MISSING' });
});

test('fails closed on a missing or malformed block hash', () => {
  assert.equal(buildTaskPacketPreview({ ...good, blockHash: 'abc' }).error, 'BLOCK_HASH_MISSING');
});

test('fails closed when the source locator is incomplete', () => {
  assert.equal(buildTaskPacketPreview({ ...good, line: undefined }).error, 'SOURCE_LOCATOR_MISSING');
});

test('checksum changes when identity changes', () => {
  const a = buildTaskPacketPreview(good).packet.checksum;
  const b = buildTaskPacketPreview({ ...good, line: 13 }).packet.checksum;
  assert.notEqual(a, b);
});

test('bounded pool never exceeds its size and keeps input order', async () => {
  let inFlight = 0;
  let peak = 0;
  const items = [5, 1, 4, 2, 3];
  const out = await runBoundedPool(items, 2, async (n) => {
    inFlight++;
    peak = Math.max(peak, inFlight);
    await new Promise((res) => setTimeout(res, n));
    inFlight--;
    return n * 10;
  });
  assert.equal(peak <= 2, true);
  assert.deepEqual(out, [50, 10, 40, 20, 30]);
});

test('ACE evidence is NOT_PROVIDED when no context is supplied', () => {
  const r = buildTaskPacketPreview(good, null);
  assert.deepEqual(r.packet.aceEvidence, { status: 'NOT_PROVIDED' });
});

test('ADMITTED ACE context yields evidence blocks, capped at five cards', () => {
  const cards = Array.from({ length: 7 }, (_, i) => ({ title: `card${i}`, sourceRef: `src/${i}.ts` }));
  const r = buildTaskPacketPreview(good, { status: 'ADMITTED', promptPacket: 'PKT', cards });
  assert.equal(r.packet.aceEvidence.status, 'ADMITTED');
  assert.equal(r.packet.aceEvidence.admittedCards.length, 5);
  assert.match(r.packet.aceEvidence.acePacket, /PKT/);
});

test('non-admitted ACE context contributes no evidence text', () => {
  const r = buildTaskPacketPreview(good, { status: 'BLOCKED', promptPacket: 'X', cards: [{ title: 'c' }] });
  assert.equal(r.packet.aceEvidence.acePacket, '');
  assert.equal(r.packet.aceEvidence.admittedCards.length, 0);
});

test('packet checksum covers admitted ACE evidence', () => {
  const a = buildTaskPacketPreview(good, {
    status: 'ADMITTED', promptPacket: 'context A', cards: [{ title: 'A', sourceRef: 'src/a.ts' }],
  });
  const b = buildTaskPacketPreview(good, {
    status: 'ADMITTED', promptPacket: 'context B', cards: [{ title: 'B', sourceRef: 'src/b.ts' }],
  });
  assert.notEqual(a.packet.checksum, b.packet.checksum);
});

import { buildReceiptInsert } from './batch-queue-receipt-insert-v1.mjs';

const okReceipt = {
  schema: 'atlas.batch-queue-receipt.v1',
  generatedAt: '2026-12-11T18:00:00.000Z',
  workboardSha256: 'sha256:' + 'b'.repeat(64),
  receiptSha256: 'sha256:' + 'c'.repeat(64),
  poolSize: 2, queued: 1, previewBuilt: 1, blocked: 0, writesPerformed: 0, outcomes: [],
};

test('receipt insert builder returns parameterized SQL with canonical=false', () => {
  const r = buildReceiptInsert(okReceipt);
  assert.equal(r.ok, true);
  assert.match(r.sql, /\$1.*\$23, false/s);
  assert.match(r.sql, /ON CONFLICT \(receipt_sha256\) DO NOTHING/);
  assert.doesNotMatch(r.sql, /'\w/); // no inlined literals
  assert.equal(r.values.length, 23);
  assert.deepEqual(r.values.slice(9), Array(14).fill(null));
});

test('receipt insert builder refuses invalid receipts without building SQL', () => {
  assert.deepEqual(buildReceiptInsert({ ...okReceipt, writesPerformed: 1 }).errors, ['WRITES_PERFORMED_NONZERO']);
  assert.deepEqual(buildReceiptInsert({ ...okReceipt, poolSize: 4 }).errors, ['POOL_SIZE_INVALID']);
  assert.deepEqual(buildReceiptInsert({ ...okReceipt, receiptSha256: 'x' }).errors, ['RECEIPT_SHA_INVALID']);
  assert.deepEqual(buildReceiptInsert({ ...okReceipt, queued: -1 }).errors, ['QUEUED_INVALID']);
  assert.deepEqual(buildReceiptInsert({ ...okReceipt, trainingEligible: true }).errors, ['TRAINING_ELIGIBILITY_NOT_AUTHORIZED']);
  assert.deepEqual(buildReceiptInsert({ ...okReceipt, featureSnapshotChecksum: 'not-a-checksum' }).errors, ['FEATURESNAPSHOTCHECKSUM_INVALID']);
  assert.deepEqual(buildReceiptInsert({ ...okReceipt, ordinalMapChecksum: 'not-a-checksum' }).errors, ['ORDINALMAPCHECKSUM_INVALID']);
  assert.deepEqual(buildReceiptInsert({ ...okReceipt, graphRevision: '  ' }).errors, ['GRAPHREVISION_INVALID']);
});
