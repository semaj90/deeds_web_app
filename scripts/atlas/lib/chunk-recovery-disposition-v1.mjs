// A plan is diagnostic. No disposition authorizes a database update.
export function classifyChunkRecoveryV1({ sourceVerified, bindingVerified, identityUnique,
  storedWorkspace, targetWorkspace, sourceRevision, boundSourceRevision, embeddingPresent,
  embeddingInputMatches, chunkerRevision }) {
  if (!identityUnique) return 'REVIEW';
  if (!bindingVerified || !targetWorkspace) return 'REVIEW';
  if (!sourceVerified || !sourceRevision || sourceRevision !== boundSourceRevision) return 'REVIEW';
  if (!chunkerRevision) return 'REVIEW';
  if (embeddingPresent && embeddingInputMatches !== true) return 'REEMBED';
  return storedWorkspace === targetWorkspace ? 'REUSE' : 'BIND';
}
