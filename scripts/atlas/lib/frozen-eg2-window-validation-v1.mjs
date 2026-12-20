import { createHash } from 'node:crypto';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');

// Validate the entire variant before comparing ranking metrics. Token counts
// remain producer measurements; this reader verifies their bound input bytes.
export function validateFrozenEg2WindowVariantV1(variant, candidates) {
  if (!variant || typeof variant.variant !== 'string' || !Array.isArray(variant.chunks) ||
      variant.windowTokenBasis !== 'EG2_RECIPE_TOKENS_INCLUDING_SPECIAL') throw Error('WINDOW_VARIANT_INVALID');
  const byId = new Map(candidates.map(c => [c.candidateId, c]));
  if (byId.size !== candidates.length) throw Error('WINDOW_PARENT_DUPLICATE');
  const seen = new Set(), spans = new Map(candidates.map(c => [c.candidateId, []]));
  const chunks = [];
  for (const c of variant.chunks) {
    const p = byId.get(c.parentCandidateId);
    if (!p || typeof c.candidateId !== 'string' || seen.has(c.candidateId) || c.parentOrdinal !== p.candidateOrdinal ||
        ['sourceRef', 'sourceRevision', 'workspaceRevision'].some(k => c[k] !== p[k])) throw Error('WINDOW_IDENTITY_INVALID');
    const bytes = Buffer.from(p.contentUtf8);
    if (!Number.isSafeInteger(c.byteStart) || !Number.isSafeInteger(c.byteEnd) || c.byteStart < 0 ||
        c.byteEnd <= c.byteStart || c.byteEnd > bytes.length) throw Error('WINDOW_SPAN_INVALID');
    const slice = bytes.subarray(c.byteStart, c.byteEnd);
    if (sha(slice) !== c.contentSha256 || typeof c.text !== 'string' || !slice.equals(Buffer.from(c.text)))
      throw Error('WINDOW_SPAN_INVALID');
    const recipe = `title: ${p.sourceRef || 'none'} | text: ${c.text.trim()}`;
    if (!Number.isSafeInteger(c.windowSize) || c.windowSize < 1 || !Number.isSafeInteger(c.overlap) ||
        c.overlap < 0 || c.overlap >= c.windowSize || !Number.isSafeInteger(c.inputTokens) ||
        c.inputTokens < 1 || c.inputTokens > c.windowSize || sha(Buffer.from(recipe)) !== c.inputSha256)
      throw Error('WINDOW_RECIPE_INVALID');
    seen.add(c.candidateId);
    spans.get(p.candidateId).push([c.byteStart, c.byteEnd]);
    chunks.push({ ...c, sourceBytes: bytes });
  }
  for (const p of candidates) {
    let end = 0;
    for (const [start, stop] of spans.get(p.candidateId).sort((a, b) => a[0] - b[0])) {
      if (start > end) throw Error('WINDOW_COVERAGE_GAP');
      end = Math.max(end, stop);
    }
    if (end !== Buffer.byteLength(p.contentUtf8)) throw Error('WINDOW_COVERAGE_GAP');
  }
  return chunks;
}
