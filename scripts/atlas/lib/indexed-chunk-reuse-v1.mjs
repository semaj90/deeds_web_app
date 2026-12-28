import { createHash } from 'node:crypto';

function sameSourceSpanMetadataV1(expected, stored) {
  if (!expected || !stored) return false;
  for (const field of ['status', 'sourceRef', 'sourceRevision', 'startByte', 'endByte']) {
    if (stored[field] !== expected[field]) return false;
  }
  const expectedDigest = expected.sourceSpanDigest ?? expected.spanSha256;
  const storedDigest = stored.sourceSpanDigest ?? stored.spanSha256;
  if (typeof expectedDigest !== 'string' || storedDigest !== expectedDigest) return false;
  for (const field of ['method', 'sourceByteLength', 'sourceAuthority', 'evidenceAdmitted']) {
    if (Object.hasOwn(expected, field) && stored[field] !== expected[field]) return false;
  }
  return true;
}

/** True only when the stored chunk text is present in the file (BOM, CRLF and outer whitespace ignored). */
export function isChunkTextInFileV1(fileText, content) {
  const normalize = (value) => value.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  if (typeof fileText !== 'string' || typeof content !== 'string') return false;
  const needle = normalize(content).trim();
  return needle.length > 0 && normalize(fileText).includes(needle);
}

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
        status = sameSourceSpanMetadataV1(expectedSpan, storedSpan)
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

/**
 * Plan a text-only refresh of one file that inserts missing chunk rows and never touches an
 * existing row. Chunk ids are path+ordinal derived, so a file whose stored chunks no longer
 * match disk is refused whole: inserting its tail would mix two revisions of the file.
 * storedRows: [{ qdrant_id, content, file_content_hash }] for the ids of `chunks`.
 */
export function planLexicalInsertOnlyV1(chunks, storedRows) {
  const byId = new Map(chunks.map((chunk) => [chunk.qdrant_id, chunk]));
  if (byId.size !== chunks.length) return { status: 'AMBIGUOUS_IDENTITY', insert: [] };
  const storedIds = new Set();
  for (const row of storedRows) {
    const chunk = byId.get(row.qdrant_id);
    if (!chunk) continue;
    if (row.content !== chunk.content
      || (row.file_content_hash != null && row.file_content_hash !== chunk.file_hash)) {
      return { status: 'CHANGED_ON_DISK', insert: [] };
    }
    storedIds.add(row.qdrant_id);
  }
  const insert = chunks.filter((chunk) => !storedIds.has(chunk.qdrant_id));
  if (insert.length === 0) return { status: 'NOTHING_MISSING', insert: [] };
  return { status: storedIds.size === 0 ? 'NEW_FILE' : 'MISSING_CHUNKS', insert };
}

/** Only public diagnostics. Never serialize source bodies, signatures or full metadata. */
export function describeIndexCandidateV1(chunk) {
  return {
    chunkId: chunk.chunk_id,
    qdrantId: chunk.qdrant_id,
    sourceRef: chunk.relative_path,
    sourceRevision: chunk.source_revision,
    workspaceRevision: chunk.workspace_revision ?? null,
    expectedContentHash: chunk.content_hash,
    expectedFileHash: chunk.file_hash,
    sourceSpan: chunk.metadata?.source_span ?? null,
    extractionRecipeRevision: chunk.metadata?.extraction_recipe_revision ?? null,
    tokenizerRevision: chunk.metadata?.tokenizer_revision ?? null,
  };
}

/** A lexical insert plan says nothing about embedding reuse or packet membership. */
export function describeLexicalPlanV1(chunks, { status, insert }) {
  const refused = status === 'AMBIGUOUS_IDENTITY' || status === 'CHANGED_ON_DISK';
  const proposed = new Set(insert.map(chunk => chunk.qdrant_id));
  return chunks.map(chunk => ({
    ...describeIndexCandidateV1(chunk),
    candidateDisposition: refused ? 'FILE_REFUSED'
      : proposed.has(chunk.qdrant_id) ? 'LEXICAL_INSERT_PROPOSED' : 'LEXICAL_ROW_PRESENT',
    eg2VectorConflict: null,
    reusable: false,
  }));
}

export function resolveReusableIndexedChunkIdsV1(expectedChunks, storedRows) {
  return new Set(classifyIndexedChunkReuseV1(expectedChunks, storedRows)
    .filter((entry) => entry.reusable)
    .map((entry) => entry.qdrant_id));
}

/**
 * Re-key the chunks of a file that changed on disk so they can be inserted next to the rows
 * of its earlier revision. Ids are derived from path + source_revision + ordinal, so the same
 * bytes always give the same ids and the earlier rows are never addressed.
 */
export function qualifyChunksBySourceRevisionV1(chunks) {
  return chunks.map((chunk, idx) => {
    const revision = chunk.source_revision;
    if (typeof revision !== 'string' || !/^sha256:[0-9a-f]{64}$/.test(revision)) {
      throw new Error(`SOURCE_REVISION_REQUIRED:${chunk.relative_path}`);
    }
    const hex = createHash('sha256')
      .update(`fullrepo-rev:v1:${chunk.relative_path}:${revision}:${idx}`)
      .digest('hex').slice(0, 32).split('');
    hex[12] = '4';
    hex[16] = ((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16);
    const h = hex.join('');
    const id = [h.slice(0, 8), h.slice(8, 12), h.slice(12, 16), h.slice(16, 20), h.slice(20)].join('-');
    return {
      ...chunk,
      qdrant_id: id,
      chunk_id: `fullrepo:${chunk.relative_path}@${revision}:${idx}`,
      metadata: { ...chunk.metadata, qdrant_id: id },
    };
  });
}

/**
 * ON CONFLICT value for codebase_chunk_index.workspace_revision. A run without an admitted
 * revision keeps the stored binding only while the source bytes are unchanged; a new or
 * unknown source_revision takes the incoming value (NULL), never the old binding.
 */
export const WORKSPACE_REVISION_ON_CONFLICT_SQL = `CASE
         WHEN EXCLUDED.workspace_revision IS NULL
           AND EXCLUDED.source_revision IS NOT NULL
           AND codebase_chunk_index.source_revision = EXCLUDED.source_revision
         THEN codebase_chunk_index.workspace_revision
         ELSE EXCLUDED.workspace_revision
       END`;
