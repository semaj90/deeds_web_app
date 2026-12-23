import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { createWave35ReadOnlyRepairToolV1 } from './wave35-readonly-repair-tool-v1.mjs';

const requireOwner = createRequire(resolve('packages/atlas-orchestrator/package.json'));
const { tool } = requireOwner('langchain');
const { z } = requireOwner('zod');
const digest = createHash('sha256').update(readFileSync('.tmp/atlas/wave35-openspec-triage-repair-v2/execution-readback.json')).digest('hex');

test('requires an exact pinned digest', () => {
  assert.throws(() => createWave35ReadOnlyRepairToolV1({ tool, z, expectedSha256: '' }), /REPAIR_DIGEST_REQUIRED/);
});
test('refuses a changed receipt', async () => {
  const lookup = createWave35ReadOnlyRepairToolV1({ tool, z, expectedSha256: '0'.repeat(64) });
  await assert.rejects(lookup.invoke({}), /REPAIR_RECEIPT_STALE/);
});
test('refuses cancelled requests before reading', async () => {
  let reads = 0;
  const controller = new AbortController();
  controller.abort();
  const lookup = createWave35ReadOnlyRepairToolV1({ tool, z, expectedSha256: digest, onRead: () => reads++ });
  await assert.rejects(lookup.invoke({}, { signal: controller.signal }), /REPAIR_LOOKUP_CANCELLED/);
  assert.equal(reads, 0);
});
test('returns bounded metadata for the pinned receipt', async () => {
  let reads = 0;
  const lookup = createWave35ReadOnlyRepairToolV1({ tool, z, expectedSha256: digest, onRead: () => reads++ });
  const result = JSON.parse(await lookup.invoke({}));
  assert.equal(result.receiptSha256, digest);
  assert.equal(result.taskClosed, false);
  assert.equal(reads, 1);
  assert.deepEqual(Object.keys(result).sort(), ['patchSha256', 'receiptSha256', 'taskClosed', 'taskKey', 'tokens']);
});
