/** Bind a raw PostgreSQL FTS score to independently verified frozen document identity. */
export function bindExternalDocFtsScoreV1(candidate, frozen, score) {
  const revision = x => typeof x === 'string' && /^sha256:[a-f0-9]{64}$/.test(x);
  const digest = x => typeof x === 'string' && /^[a-f0-9]{64}$/.test(x);
  if (!candidate || !frozen || !revision(candidate.sourceRevision) || !revision(candidate.chunkEvidenceRevision)
    || !digest(candidate.chunkChecksum) || !Number.isSafeInteger(candidate.startByte)
    || !Number.isSafeInteger(candidate.endByte) || candidate.startByte < 0 || candidate.endByte <= candidate.startByte
    || !Number.isSafeInteger(frozen.ordinal) || frozen.ordinal < 0 || frozen.issues?.length !== 0
    || frozen.chunkId !== candidate.chunkId || frozen.pageId !== candidate.pageId
    || frozen.pageEvidenceRevision !== candidate.sourceRevision
    || frozen.chunkEvidenceRevision !== candidate.chunkEvidenceRevision
    || frozen.chunkDigest !== 'sha256:' + candidate.chunkChecksum
    || frozen.startByte !== candidate.startByte || frozen.endByte !== candidate.endByte) {
    return { lexicalScore: null, sourceRevisionMatch: false, reason: 'FROZEN_IDENTITY_UNQUALIFIED' };
  }
  if (typeof score !== 'number' || !Number.isFinite(score) || score <= 0)
    return { lexicalScore: null, sourceRevisionMatch: true, reason: 'FTS_SCORE_UNAVAILABLE' };
  return { lexicalScore: score, sourceRevisionMatch: true, reason: null };
}
