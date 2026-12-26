import { createHash } from 'node:crypto';

const SHA256_REVISION = /^sha256:[0-9a-f]{64}$/;

export function buildChunkExtractionRecipeRevisionV1(sources) {
  if (!Array.isArray(sources) || sources.length === 0) throw new TypeError('RECIPE_SOURCES_REQUIRED');
  const normalized = sources.map((source) => {
    if (!source || typeof source.sourceRef !== 'string' || !source.sourceRef.trim()
      || !(Buffer.isBuffer(source.bytes) || source.bytes instanceof Uint8Array) || source.bytes.length === 0) {
      throw new TypeError('RECIPE_SOURCE_INVALID');
    }
    return { sourceRef: source.sourceRef.replaceAll('\\', '/'), bytes: Buffer.from(source.bytes) };
  }).sort((a, b) => a.sourceRef.localeCompare(b.sourceRef));
  if (new Set(normalized.map(({ sourceRef }) => sourceRef)).size !== normalized.length) {
    throw new TypeError('RECIPE_SOURCE_DUPLICATE');
  }

  const hash = createHash('sha256');
  hash.update('atlas.chunk-extraction-recipe.v1\0', 'utf8');
  for (const source of normalized) {
    hash.update(source.sourceRef, 'utf8');
    hash.update('\0', 'utf8');
    hash.update(String(source.bytes.length), 'ascii');
    hash.update('\0', 'utf8');
    hash.update(source.bytes);
    hash.update('\0', 'utf8');
  }
  return `sha256:${hash.digest('hex')}`;
}

export function buildChunkProvenanceMetadataV1({ sourceSpan, extractionRecipeRevision, tokenizerRevision = null }) {
  if (typeof extractionRecipeRevision !== 'string' || !SHA256_REVISION.test(extractionRecipeRevision)) {
    throw new TypeError('EXTRACTION_RECIPE_REVISION_INVALID');
  }
  if (tokenizerRevision !== null && (typeof tokenizerRevision !== 'string' || tokenizerRevision.trim().length === 0)) {
    throw new TypeError('TOKENIZER_REVISION_INVALID');
  }

  let persistedSpan = null;
  if (sourceSpan?.status === 'BYTE_MATCH_NOT_ADMITTED') {
    if (typeof sourceSpan.sourceRef !== 'string' || sourceSpan.sourceRef.trim().length === 0
      || !SHA256_REVISION.test(sourceSpan.sourceRevision)
      || !SHA256_REVISION.test(sourceSpan.sourceSpanDigest)
      || !Number.isSafeInteger(sourceSpan.startByte) || sourceSpan.startByte < 0
      || !Number.isSafeInteger(sourceSpan.endByte) || sourceSpan.endByte <= sourceSpan.startByte
      || !['EXACT_PRODUCER_BYTE_RANGE', 'UNIQUE_EXACT_CONTENT_MATCH'].includes(sourceSpan.method)
      || sourceSpan.sourceAuthority !== 'NOT_VERIFIED' || sourceSpan.evidenceAdmitted !== false) {
      throw new TypeError('SOURCE_SPAN_OBSERVATION_INVALID');
    }
    persistedSpan = { ...sourceSpan };
  }

  return {
    source_span: persistedSpan,
    extraction_recipe_revision: extractionRecipeRevision,
    tokenizer_revision: tokenizerRevision,
    tokenizer_status: tokenizerRevision === null ? 'NOT_USED_CHARACTER_CHUNKING' : 'USED',
  };
}

/**
 * Build a metadata-only refresh proposal for rows whose bytes and canonical row identity
 * already match the current producer. This is a planner only: it never executes SQL and
 * deliberately keeps source-span observations unadmitted.
 */
export function planChunkProvenanceRefreshV1(expectedChunks, storedRows) {
  const expectedById = new Map();
  const ambiguous = new Set();
  for (const chunk of expectedChunks ?? []) {
    if (typeof chunk?.qdrant_id !== 'string' || !chunk.qdrant_id) continue;
    if (expectedById.has(chunk.qdrant_id)) ambiguous.add(chunk.qdrant_id);
    else expectedById.set(chunk.qdrant_id, chunk);
  }
  const storedById = new Map();
  for (const row of storedRows ?? []) {
    if (typeof row?.qdrant_id !== 'string' || !row.qdrant_id) continue;
    if (storedById.has(row.qdrant_id)) ambiguous.add(row.qdrant_id);
    else storedById.set(row.qdrant_id, row);
  }

  return [...expectedById].map(([qdrantId, expected]) => {
    const stored = storedById.get(qdrantId);
    let status = 'REFRESH_ELIGIBLE';
    const provenance = expected.metadata;
    const span = provenance?.source_span;
    if (ambiguous.has(qdrantId)) status = 'AMBIGUOUS_IDENTITY';
    else if (!stored) status = 'STORED_ROW_MISSING';
    else if (stored.content !== expected.content || stored.content_hash !== expected.content_hash) status = 'CHUNK_CONTENT_MISMATCH';
    else if (stored.file_content_hash !== expected.file_hash) status = 'SOURCE_BYTES_MISMATCH';
    else if (stored.source_revision !== expected.source_revision) status = 'SOURCE_REVISION_MISMATCH';
    else if (stored.workspace_revision !== expected.workspace_revision) status = 'WORKSPACE_REVISION_MISMATCH';
    else if (span?.status !== 'BYTE_MATCH_NOT_ADMITTED'
      || span.sourceAuthority !== 'NOT_VERIFIED' || span.evidenceAdmitted !== false) status = 'SPAN_NOT_A_DIAGNOSTIC';
    else if (!isValidRefreshSpanV1(expected, span)) status = 'SOURCE_SPAN_INVALID';
    else if (stored.metadata?.source_span && !sameSpanForRefreshV1(stored.metadata.source_span, span)) status = 'STORED_SPAN_CONFLICT';
    else if (stored.metadata?.extraction_recipe_revision
      && stored.metadata.extraction_recipe_revision !== provenance.extraction_recipe_revision) status = 'RECIPE_REVISION_CONFLICT';
    else if (stored.metadata?.extraction_recipe_revision === provenance.extraction_recipe_revision
      && sameSpanForRefreshV1(stored.metadata?.source_span, span)) status = 'ALREADY_CURRENT';

    return {
      qdrant_id: qdrantId,
      status,
      patch: status === 'REFRESH_ELIGIBLE'
        ? {
            source_span: span,
            extraction_recipe_revision: provenance.extraction_recipe_revision,
            tokenizer_revision: provenance.tokenizer_revision,
            tokenizer_status: provenance.tokenizer_status,
          }
        : null,
      canonicalAuthority: false,
      writesPerformed: false,
    };
  });
}

function isValidRefreshSpanV1(expected, span) {
  const sourceHash = expected.source_revision?.replace(/^sha256:/, '');
  const spanDigest = span.sourceSpanDigest ?? span.spanSha256;
  return typeof expected.source_revision === 'string'
    && SHA256_REVISION.test(expected.source_revision)
    && typeof expected.file_hash === 'string'
    && /^[0-9a-f]{64}$/.test(expected.file_hash)
    && expected.file_hash === sourceHash
    && span.sourceRef === expected.relative_path
    && span.sourceRevision === expected.source_revision
    && Number.isSafeInteger(span.startByte) && span.startByte >= 0
    && Number.isSafeInteger(span.endByte) && span.endByte > span.startByte
    && span.endByte - span.startByte === Buffer.byteLength(expected.content, 'utf8')
    && typeof spanDigest === 'string' && SHA256_REVISION.test(spanDigest)
    && ['EXACT_PRODUCER_BYTE_RANGE', 'UNIQUE_EXACT_CONTENT_MATCH'].includes(span.method);
}

function sameSpanForRefreshV1(left, right) {
  if (!left || !right) return false;
  const leftDigest = left.sourceSpanDigest ?? left.spanSha256;
  const rightDigest = right.sourceSpanDigest ?? right.spanSha256;
  return left.status === right.status
    && left.sourceRef === right.sourceRef
    && left.sourceRevision === right.sourceRevision
    && left.startByte === right.startByte
    && left.endByte === right.endByte
    && leftDigest === rightDigest;
}
