import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { inspectEg2Fp32ArchiveV1 } from './eg2-original-fp32-archive-v1.mjs';
const sha = b => createHash('sha256').update(b).digest('hex');
function fixture() {
  const bytes = Buffer.alloc(6144, 1), ids = ['a', 'b'];
  const receipt = { cohortSize: 2, representationId: 'semantic_768_eg2_trt_rtx_v1',
    cohortSha256: 'sha256:' + sha(Buffer.concat([bytes, Buffer.from(ids.join('\n'))])) };
  return { bytes, ids, receipt, proposals: [
    { chunkRowId: 'a', expectedFp32Sha256: sha(bytes.subarray(0, 3072)) },
    { chunkRowId: 'b' }, { chunkRowId: 'c' } ] };
}
test('archive matches never confer authority', () => {
  assert.deepEqual(inspectEg2Fp32ArchiveV1(fixture()).map(x => x.status),
    ['HASH_MATCH_REQUIRES_LINEAGE', 'RECEIPT_REQUIRED', 'ABSENT']);
});
test('rejects altered bytes, duplicate IDs and wrong dimensions', () => {
  const a = fixture(); a.bytes[0] ^= 1;
  assert.throws(() => inspectEg2Fp32ArchiveV1(a), /CHECKSUM_MISMATCH/);
  const b = fixture(); b.ids[1] = 'a';
  assert.throws(() => inspectEg2Fp32ArchiveV1(b), /LAYOUT_INVALID/);
  const c = fixture(); c.bytes = c.bytes.subarray(1);
  assert.throws(() => inspectEg2Fp32ArchiveV1(c), /LAYOUT_INVALID/);
});
