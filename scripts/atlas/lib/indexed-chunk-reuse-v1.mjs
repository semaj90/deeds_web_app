export function classifyIndexedChunkReuseV1(expectedChunks, storedRows) {
  const expectedById = new Map();
  const ambiguousExpectedIds = new Set();
  for (const chunk of expectedChunks) {
    if (!chunk || typeof chunk.qdrant_id !== 'string' || !chunk.qdrant_id) continue;
    if (expectedById.has(chunk.qdrant_id)) ambiguousExpectedIds.add(chunk.qdrant_id);
    else expectedById.set(chunk.qdrant_id, chunk);
  }

  const storedById = new Map();
  const ambiguousStoredIds = new Set();
  for (const row of storedRows) {
    if (!row || typeof row.qdrant_id !== 'string' || !row.qdrant_id) continue;
    if (storedById.has(row.qdrant_id)) ambiguousStoredIds.add(row.qdrant_id);
    else storedById.set(row.qdrant_id, row);
  }

  return [...expectedById].map(([id, expected]) => {
    let status;
    const stored = storedById.get(id);
    if (ambiguousExpectedIds.has(id) || ambiguousStoredIds.has(id)) {
      status = 'AMBIGUOUS_IDENTITY';
    } else if (!stored) {
      status = 'STORED_ROW_MISSING';
    } else if (typeof expected.content_hash !== 'string' || !expected.content_hash
      || typeof expected.file_hash !== 'string' || !expected.file_hash) {
      status = 'EXPECTED_HASH_UNAVAILABLE';
    } else if (stored.content_hash !== expected.content_hash) {
      status = 'CHUNK_CONTENT_HASH_MISMATCH';
    } else if (stored.file_content_hash !== expected.file_hash) {
      status = 'SOURCE_FILE_HASH_MISMATCH';
    } else if (expected.source_revision != null
      && stored.source_revision !== expected.source_revision) {
      status = 'SOURCE_REVISION_MISMATCH';
    } else if (expected.workspace_revision != null
      && stored.workspace_revision !== expected.workspace_revision) {
      status = 'WORKSPACE_REVISION_MISMATCH';
    } else if (stored.metadata?.packet_key === id) {
      status = 'PROJECTION_ID_MISLABELED_AS_PACKET_KEY';
    } else {
      const expectedSpan = expected.metadata?.source_span;
      if (expectedSpan?.status === 'BYTE_MATCH_NOT_ADMITTED') {
        const storedSpan = stored.metadata?.source_span;
        status = storedSpan && storedSpan.status === expectedSpan.status
          && storedSpan.sourceRef === expectedSpan.sourceRef
          && storedSpan.sourceRevision === expectedSpan.sourceRevision
          && storedSpan.startByte === expectedSpan.startByte
          && storedSpan.endByte === expectedSpan.endByte
          && storedSpan.spanSha256 === expectedSpan.spanSha256
          ? 'EXACT_MATCH'
          : 'SOURCE_SPAN_METADATA_MISMATCH';
      } else {
        status = 'EXACT_MATCH';
      }
    }
    return { qdrant_id: id, status, reusable: status === 'EXACT_MATCH' };
  });
}

/**
 * Chunk ids whose stored row owns an EG2 vector and whose stored text differs from the
 * incoming text. Chunk ids are path+ordinal derived, so overwriting such a row would leave
 * the vector attached to text it was not computed from.
 * storedRows: [{ qdrant_id, content, has_eg2_vector }]
 */
export function findEg2ContentConflictIdsV1(expectedChunks, storedRows) {
  const incoming = new Map();
  for (const chunk of expectedChunks) incoming.set(chunk.qdrant_id, chunk.content);
  return storedRows
    .filter((row) => row.has_eg2_vector === true
      && incoming.has(row.qdrant_id)
      && row.content !== incoming.get(row.qdrant_id))
    .map((row) => row.qdrant_id);
}

export function resolveReusableIndexedChunkIdsV1(expectedChunks, storedRows) {
  return new Set(classifyIndexedChunkReuseV1(expectedChunks, storedRows)
    .filter((entry) => entry.reusable)
    .map((entry) => entry.qdrant_id));
}
