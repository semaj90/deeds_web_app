import test from 'node:test';
import assert from 'node:assert/strict';
import { buildGraphifyDailyStageReceiptsV1 as build } from './graphify-daily-stage-receipts-v1.mjs';

const report = () => ({ runId: 'run-1', repositoryRevision: 'revision-1',
  stages: { snapshot: { status: 'PROVEN', totalFiles: 2 }, semantic: { status: 'PARTIAL' } } });
test('binds observations to run, revision and content without authorizing cache reuse', () => {
  const receipts = build(report());
  assert.equal(receipts.length, 2);
  assert.ok(receipts.every(r => !r.canonicalAuthority && !r.cacheReuseAuthorized && !r.writesPerformed));
  const changed = report(); changed.stages.snapshot.totalFiles++;
  assert.notEqual(build(changed)[1].receiptChecksum, receipts[1].receiptChecksum);
  assert.deepEqual(build(report()), receipts);
});
test('rejects missing identity and invalid status', () => {
  assert.throws(() => build({ ...report(), runId: '' }), /IDENTITY_REQUIRED/);
  assert.throws(() => build({ ...report(), stages: { x: { status: 'CACHED' } } }), /STATUS_INVALID/);
});
