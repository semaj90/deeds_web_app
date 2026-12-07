import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  EG2_TARGET_REPRESENTATION_ID,
  evaluateEg2Phase16ReadinessV1,
  validateEg2AeReceiptV1,
} from './eg2-phase16-latent-gate-v1.mts';

test('validateEg2AeReceiptV1 fails closed on missing or EG1 legacy_v3_768_384_256 receipts', () => {
  const missing = validateEg2AeReceiptV1(null);
  assert.equal(missing.ok, false);
  assert.equal(missing.code, 'EG2_AE_RECEIPT_MISSING');

  const legacyReceipt = path.resolve('docs/reports/latent-autoencoder-training-receipt-v3-full01.json');
  const legacyRes = validateEg2AeReceiptV1(legacyReceipt);
  assert.equal(legacyRes.ok, false);
  assert.equal(legacyRes.code, 'EG2_AE_CHECKPOINT_FAMILY_MISMATCH');
});

test('validateEg2AeReceiptV1 and evaluateEg2Phase16ReadinessV1 pass only with EG2 receipt and full cohort', () => {
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'eg2-ae-receipt-'));
  try {
    const validPath = path.join(tmpDir, 'eg2-ae-receipt.json');
    writeFileSync(
      validPath,
      JSON.stringify({
        architecture_id: 'eg2_768_512_256_128',
        input_representation_revision: `${EG2_TARGET_REPRESENTATION_ID}:sha256:${'a'.repeat(64)}`,
        model_checksum: 'b'.repeat(64),
      }),
    );

    const receipt = validateEg2AeReceiptV1(validPath);
    assert.equal(receipt.ok, true);
    assert.equal(receipt.code, 'EG2_AE_RECEIPT_VALID');

    const partial = evaluateEg2Phase16ReadinessV1({ eg2RowCount: 15404, receipt });
    assert.equal(partial.status, 'BLOCKED_UNTIL_EG2_BACKFILL_AND_AE_TRAIN');
    assert.ok(partial.blockers.some((b) => b.startsWith('EG2_CORPUS_INCOMPLETE:15404/274428')));

    const ready = evaluateEg2Phase16ReadinessV1({ eg2RowCount: 274428, receipt });
    assert.equal(ready.status, 'EG2_PHASE16_READY');
    assert.equal(ready.canonicalAuthority, false);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});
