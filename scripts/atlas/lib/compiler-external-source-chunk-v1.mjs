import { createHash } from 'node:crypto';
import { qualifyNormalizedLineEndingSpanV1 } from './chunk-source-span-v1.mjs';

/** Compiler declaration spans can bind to bytes without establishing symbol identity. */
export function qualifyCompilerExternalSourceChunkV1({ sourceBytes, sourceRef, declaration, chunks }) {
  const digest = b => 'sha256:' + createHash('sha256').update(b).digest('hex');
  const sha = b => createHash('sha256').update(b).digest('hex');
  if (!Buffer.isBuffer(sourceBytes) || digest(sourceBytes) !== declaration.sourceSha256 ||
      !Number.isSafeInteger(declaration.startByte) || !Number.isSafeInteger(declaration.endByte) ||
      declaration.startByte < 0 || declaration.endByte <= declaration.startByte || declaration.endByte > sourceBytes.length ||
      !declaration.kind) return { status: 'TARGET_SOURCE_UNVERIFIED' };
  const matches = [];
  const overlaps = [];
  const coverage = { candidateRows: chunks.length, revisionMatches: 0, hashMatches: 0, sourceSpanMatches: 0 };
  for (const chunk of chunks) {
    if (chunk.source_ref !== sourceRef || chunk.source_revision !== declaration.sourceSha256 || typeof chunk.content !== 'string') continue;
    coverage.revisionMatches++;
    const prefix = `fullrepo:${sourceRef}:`;
    const ordinal = chunk.chunk_id?.startsWith(prefix) ? chunk.chunk_id.slice(prefix.length) : '';
    if (sha(chunk.content) !== chunk.content_hash &&
        (!/^\d+$/.test(ordinal) || sha(`${sourceRef}:${ordinal}:${chunk.content}`) !== chunk.content_hash)) continue;
    coverage.hashMatches++;
    const span = qualifyNormalizedLineEndingSpanV1({ sourceBytes, chunkContent: chunk.content, sourceRef });
    if (span.status === 'BYTE_MATCH_NOT_ADMITTED') coverage.sourceSpanMatches++;
    if (span.status === 'BYTE_MATCH_NOT_ADMITTED' && span.startByte < declaration.endByte && span.endByte > declaration.startByte)
      overlaps.push({ id: chunk.id, start: span.startByte, end: span.endByte });
    if (span.status === 'BYTE_MATCH_NOT_ADMITTED' && span.startByte <= declaration.startByte && span.endByte >= declaration.endByte)
      matches.push(chunk.id);
  }
  let cursor = declaration.startByte;
  const covering = [];
  for (const span of overlaps.sort((a,b) => a.start - b.start || b.end - a.end || String(a.id).localeCompare(String(b.id)))) {
    if (span.start > cursor) break;
    if (span.end > cursor) { covering.push(span.id); cursor = span.end; }
    if (cursor >= declaration.endByte) break;
  }
  const multi = matches.length === 0 && cursor >= declaration.endByte && covering.length > 1;
  return { status: matches.length === 1 ? 'SOURCE_CHUNK_PROPOSAL' : matches.length ? 'AMBIGUOUS_CHUNK'
      : multi ? 'MULTI_CHUNK_SPAN_PROPOSAL' : coverage.candidateRows > 0 && coverage.revisionMatches === 0
        ? 'TARGET_CHUNK_REVISION_STALE' : 'NO_VERIFIED_CHUNK',
    targetChunkId: matches.length === 1 ? matches[0] : null, targetChunkIds: multi ? covering : [], symbolVersionId: null, coverage };
}
