import { createHash } from 'node:crypto';
import { verifyNormalizedLineEndingSpanReadbackV1, verifyChunkSourceSpanReadbackV1 } from './chunk-source-span-v1.mjs';

// Bind observed identifiers to verified chunk bytes without inventing symbol IDs.
export function proposeSvelteCompilerChunkBindingsV1({ sourceBytes, sourceRef, sourceRevision, workspaceRevision, chunks, observation }) {
  const hash = b => 'sha256:' + createHash('sha256').update(b).digest('hex');
  if (!Buffer.isBuffer(sourceBytes) || hash(sourceBytes) !== sourceRevision || observation.sourceSha256 !== sourceRevision ||
      observation.sourceRef !== sourceRef || observation.sourceRevision !== sourceRevision ||
      observation.workspaceRevision !== workspaceRevision || observation.outcome !== 'ANALYZED') throw Error('SVELTE_PROPOSAL_SOURCE_MISMATCH');
  const seen = new Set();
  const verified = chunks.map(({ chunkId, content, descriptor }) => {
    if (!chunkId || seen.has(chunkId)) throw Error('SVELTE_PROPOSAL_CHUNK_DUPLICATE');
    seen.add(chunkId);
    const verify = descriptor?.method === 'UNIQUE_CRLF_TO_LF_NORMALIZED_MATCH'
      ? verifyNormalizedLineEndingSpanReadbackV1 : verifyChunkSourceSpanReadbackV1;
    const proof = verify({ descriptor, sourceBytes, chunkBytes: Buffer.from(content), expectedSourceRef: sourceRef, expectedSourceRevision: sourceRevision });
    if (!proof.verified) throw Error('SVELTE_PROPOSAL_CHUNK_UNVERIFIED');
    return { chunkId, start: descriptor.startByte, end: descriptor.endByte, chunkSha256: hash(content) };
  });
  const results = [];
  const declarations = new Map();
  for (const o of observation.observations) {
    if (o.declarationName && o.symbolFound) {
      const key = `${o.startByte}:${o.endByte}:${o.name}`;
      declarations.set(key, (declarations.get(key) ?? 0) + 1);
    }
  }
  for (const o of observation.observations) {
    if (!Number.isSafeInteger(o.startByte) || !Number.isSafeInteger(o.endByte) || o.startByte < 0 || o.endByte <= o.startByte ||
        o.endByte > sourceBytes.length || !sourceBytes.subarray(o.startByte, o.endByte).equals(Buffer.from(o.name)))
      throw Error('SVELTE_PROPOSAL_IDENTIFIER_SPAN_INVALID');
    const matches = verified.filter(c => c.start <= o.startByte && c.end >= o.endByte);
    const target = o.declarationName ? null : o.localDeclarationSpans?.length === 1 ? o.localDeclarationSpans[0] : null;
    if (target && !sourceBytes.subarray(target.startByte, target.endByte).equals(Buffer.from(target.name)))
      throw Error('SVELTE_PROPOSAL_TARGET_SPAN_INVALID');
    const targetMatches = target ? verified.filter(c => c.start <= target.startByte && c.end >= target.endByte) : [];
    const targetDeclared = target && declarations.get(`${target.startByte}:${target.endByte}:${target.name}`) === 1;
    results.push({ name: o.name, startByte: o.startByte, endByte: o.endByte,
      status: matches.length === 1 ? 'SOURCE_CHUNK_PROPOSAL' : matches.length ? 'AMBIGUOUS_CHUNK' : 'NO_CONTAINING_CHUNK',
      chunkId: matches.length === 1 ? matches[0].chunkId : null, declarationName: o.declarationName,
      localTarget: target ? { name: target.name, startByte: target.startByte, endByte: target.endByte } : null,
      targetChunkId: targetDeclared && targetMatches.length === 1 ? targetMatches[0].chunkId : null,
      targetStatus: !target ? 'NO_UNIQUE_LOCAL_TARGET' : !targetDeclared ? 'DECLARATION_UNVERIFIED'
        : targetMatches.length === 1 ? 'SOURCE_CHUNK_PROPOSAL' : targetMatches.length ? 'AMBIGUOUS_CHUNK' : 'NO_CONTAINING_CHUNK',
      symbolVersionId: null });
  }
  return { results, canonicalAuthority: false, writesPerformed: false };
}
