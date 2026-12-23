import { createHash } from 'node:crypto';

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const ROW_BYTES = 768 * 4;

// Archive format: contiguous FP32LE rows, followed in the receipt hash by
// newline-joined IDs. An archive match is not a producer or workspace grant.
export function inspectEg2Fp32ArchiveV1({ bytes, ids, receipt, proposals }) {
  if (!Buffer.isBuffer(bytes) || !Array.isArray(ids) ||
      ids.some(id => typeof id !== 'string' || !id || id.includes('\n')) ||
      new Set(ids).size !== ids.length || bytes.length !== ids.length * ROW_BYTES ||
      receipt.cohortSize !== ids.length || receipt.representationId !== 'semantic_768_eg2_trt_rtx_v1')
    throw Error('EG2_ARCHIVE_LAYOUT_INVALID');
  const cohortHash = 'sha256:' + createHash('sha256').update(bytes).update(ids.join('\n')).digest('hex');
  if (cohortHash !== receipt.cohortSha256) throw Error('EG2_ARCHIVE_CHECKSUM_MISMATCH');
  const index = new Map(ids.map((id, ordinal) => [id, ordinal]));
  return proposals.map(p => {
    const ordinal = index.get(p.chunkRowId);
    if (ordinal === undefined) return { chunkRowId: p.chunkRowId, status: 'ABSENT', ordinal: null, rowSha256: null };
    const rowSha256 = digest(bytes.subarray(ordinal * ROW_BYTES, (ordinal + 1) * ROW_BYTES));
    const expected = p.expectedFp32Sha256?.replace(/^sha256:/, '');
    return { chunkRowId: p.chunkRowId, ordinal, rowSha256,
      status: !expected ? 'RECEIPT_REQUIRED' : expected === rowSha256 ? 'HASH_MATCH_REQUIRES_LINEAGE' : 'HASH_MISMATCH' };
  });
}
