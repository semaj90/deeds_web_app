// Diagnostic classification only. No result grants workspace or write authority.
export function classifyWorkspaceOverlapV1({ sourceBytesPresent, sourceRevisionMatches, chunkCount, verifiedSpanCount }) {
  if (!Number.isSafeInteger(chunkCount) || !Number.isSafeInteger(verifiedSpanCount)
    || chunkCount < 0 || verifiedSpanCount < 0 || verifiedSpanCount > chunkCount) {
    throw new Error('INVALID_CHUNK_COUNTS');
  }
  if (!sourceBytesPresent) return 'SOURCE_BYTES_MISSING';
  if (!sourceRevisionMatches) return 'SOURCE_DRIFTED';
  if (!chunkCount) return 'CANONICAL_REBUILD_REQUIRED';
  if (verifiedSpanCount !== chunkCount) return 'CHUNK_SPAN_UNVERIFIED';
  return 'HISTORICAL_SOURCE_BOUND';
}
