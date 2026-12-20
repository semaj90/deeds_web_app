import { createHash } from 'node:crypto';
import { qualifyChunkSourceSpanV1, verifyChunkSourceSpanReadbackV1 } from './chunk-source-span-v1.mjs';
import { replacementQdrantIdV1 } from './eg2-rechunk-plan-v1.mjs';

const sha = bytes => `sha256:${createHash('sha256').update(bytes).digest('hex')}`;

// A source-only proposal. It never reuses a historical chunk identity or grants admission.
export function proposeSymbolRechunkV1({ sourceBytes, sourceRef, sourceRevision, symbolVersionId, symbolSpan, symbolSpanDigest }) {
  if (!(sourceBytes instanceof Uint8Array) || !sourceRef || !symbolVersionId ||
      !/^sha256:[a-f0-9]{64}$/.test(sourceRevision ?? '') || sha(sourceBytes) !== sourceRevision ||
      symbolSpan?.space !== 'raw') throw new Error('SYMBOL_RECHUNK_SCOPE_INVALID');
  const bytes = Buffer.from(sourceBytes);
  const { startByte, endByte } = symbolSpan;
  if (!Number.isSafeInteger(startByte) || !Number.isSafeInteger(endByte) || startByte < 0 ||
      endByte <= startByte || endByte > bytes.length) throw new Error('SYMBOL_RECHUNK_SPAN_INVALID');
  const spanBytes = bytes.subarray(startByte, endByte);
  if (sha(spanBytes) !== symbolSpanDigest) throw new Error('SYMBOL_RECHUNK_DIGEST_MISMATCH');
  const content = spanBytes.toString('utf8');
  const descriptor = qualifyChunkSourceSpanV1({ sourceBytes: bytes, chunkContent: content, sourceRef, startByte, endByte });
  if (descriptor.status !== 'BYTE_MATCH_NOT_ADMITTED') throw new Error('SYMBOL_RECHUNK_SOURCE_REJECTED');
  const readback = verifyChunkSourceSpanReadbackV1({ descriptor, sourceBytes: bytes, chunkBytes: spanBytes,
    expectedSourceRef: sourceRef, expectedSourceRevision: sourceRevision });
  if (!readback.verified) throw new Error('SYMBOL_RECHUNK_READBACK_FAILED');
  return { schema: 'atlas.symbol-rechunk-proposal.v1', status: 'PROPOSAL_ONLY', sourceRef, sourceRevision,
    symbolVersionId, span: { space: 'raw', startByte, endByte }, symbolSpanDigest,
    replacementId: replacementQdrantIdV1({ sourceRef, sourceRevision, startByte, endByte }),
    descriptor, byteLength: spanBytes.length, sourceCoverage: 1, readbackVerified: true,
    workspaceAdmitted: false, servingAdmitted: false, canonicalWrites: false };
}
