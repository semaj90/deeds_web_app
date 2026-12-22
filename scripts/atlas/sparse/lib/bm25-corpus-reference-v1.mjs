import { createHash } from 'node:crypto';

const TOKENIZER_REVISION = 'atlas-code-aware-unicode-nfkc-full-plus-parts-v1';
const SHA256_REVISION = /^sha256:[0-9a-f]{64}$/i;
const sha256 = (value) => createHash('sha256').update(value).digest('hex');

function uint32le(values) {
  const bytes = Buffer.allocUnsafe(values.length * 4);
  values.forEach((value, index) => bytes.writeUInt32LE(value, index * 4));
  return bytes;
}

function float32le(values) {
  const bytes = Buffer.allocUnsafe(values.length * 4);
  values.forEach((value, index) => bytes.writeFloatLE(value, index * 4));
  return bytes;
}

function splitIdentifierParts(surface) {
  return surface
    .replace(/([a-z0-9])([A-Z])/gu, '$1 $2')
    .replace(/([A-Z])([A-Z][a-z])/gu, '$1 $2')
    .split(/[\s_.$-]+/u)
    .filter(Boolean)
    .map((token) => token.toLocaleLowerCase('en-US'));
}

export function tokenizeCodeAwareBm25V1(text) {
  if (typeof text !== 'string') throw new TypeError('BM25_TEXT_REQUIRED');
  const surfaces = text.normalize('NFKC').match(/[\p{L}\p{N}_$]+(?:[.-][\p{L}\p{N}_$]+)*/gu) ?? [];
  const tokens = [];
  for (const surface of surfaces) {
    const exact = surface.toLocaleLowerCase('en-US');
    if (exact) tokens.push(exact);
    tokens.push(...splitIdentifierParts(surface));
  }
  return tokens;
}

function validateDocuments(documents) {
  if (!Array.isArray(documents) || documents.length === 0) throw new Error('BM25_CORPUS_EMPTY');
  const ids = new Set();
  const sourceSpans = new Set();
  return documents.map((document) => {
    if (!document || typeof document !== 'object'
      || typeof document.candidateId !== 'string' || !document.candidateId.trim()
      || typeof document.sourceRef !== 'string' || !document.sourceRef.trim()
      || typeof document.sourceRevision !== 'string' || !SHA256_REVISION.test(document.sourceRevision)
      || typeof document.workspaceRevision !== 'string' || !SHA256_REVISION.test(document.workspaceRevision)
      || !Number.isSafeInteger(document.ordinal) || document.ordinal < 0
      || !Number.isSafeInteger(document.byteStart) || document.byteStart < 0
      || !Number.isSafeInteger(document.byteEnd) || document.byteEnd <= document.byteStart
      || typeof document.text !== 'string'
      || !(Buffer.isBuffer(document.sourceBytes) || document.sourceBytes instanceof Uint8Array)) {
      throw new Error('BM25_DOCUMENT_IDENTITY_INVALID');
    }
    if (ids.has(document.candidateId)) throw new Error('BM25_CANDIDATE_ID_DUPLICATE');
    ids.add(document.candidateId);
    const sourceSpanKey = JSON.stringify([
      document.sourceRef, document.sourceRevision, document.byteStart, document.byteEnd,
    ]);
    if (sourceSpans.has(sourceSpanKey)) throw new Error('BM25_SOURCE_SPAN_DUPLICATE');
    sourceSpans.add(sourceSpanKey);
    const sourceBytes = Buffer.from(document.sourceBytes);
    const sourceDigest = sha256(sourceBytes);
    const textBytes = Buffer.from(document.text, 'utf8');
    const contentSha256 = sha256(textBytes);
    if (typeof document.contentSha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(document.contentSha256)
      || document.contentSha256 !== contentSha256
      || document.sourceRevision !== `sha256:${sourceDigest}`
      || document.byteEnd > sourceBytes.length
      || document.byteEnd - document.byteStart !== textBytes.length
      || !sourceBytes.subarray(document.byteStart, document.byteEnd).equals(textBytes)) {
      throw new Error('BM25_CONTENT_CHECKSUM_MISMATCH');
    }
    const tokens = tokenizeCodeAwareBm25V1(document.text);
    const tf = new Map();
    for (const token of tokens) tf.set(token, (tf.get(token) ?? 0) + 1);
    return {
      candidateId: document.candidateId,
      sourceRef: document.sourceRef,
      sourceRevision: document.sourceRevision,
      workspaceRevision: document.workspaceRevision,
      byteStart: document.byteStart,
      byteEnd: document.byteEnd,
      ordinal: document.ordinal,
      contentSha256,
      sourceBytesSha256: sourceDigest,
      tokens,
      termFrequency: tf,
      documentLength: tokens.length,
    };
  });
}

function buildSparseMatrices(documents, vocabularySize) {
  const rowCount = documents.length;
  const csrRowPtr = [0];
  const csrColIdx = [];
  const csrValues = [];
  const cscColumns = Array.from({ length: vocabularySize }, () => []);

  for (let row = 0; row < rowCount; row += 1) {
    for (const weight of documents[row].weights) {
      const col = Number(weight.tokenId) - 1;
      const value = Math.fround(Number(weight.weight));
      if (!Number.isSafeInteger(col) || col < 0 || col >= vocabularySize || !Number.isFinite(value)) {
        throw new Error('BM25_SPARSE_MATRIX_ENTRY_INVALID');
      }
      csrColIdx.push(col);
      csrValues.push(value);
      cscColumns[col].push({ row, value });
    }
    if (csrColIdx.length > 0xffff_ffff) throw new Error('BM25_SPARSE_MATRIX_TOO_LARGE');
    csrRowPtr.push(csrColIdx.length);
  }

  const cscColPtr = [0];
  const cscRowIdx = [];
  const cscValues = [];
  for (const entries of cscColumns) {
    for (const entry of entries) {
      cscRowIdx.push(entry.row);
      cscValues.push(entry.value);
    }
    cscColPtr.push(cscRowIdx.length);
  }

  const checksumBytes = {
    csrRowPtrSha256: sha256(uint32le(csrRowPtr)),
    csrColIdxSha256: sha256(uint32le(csrColIdx)),
    csrValuesSha256: sha256(float32le(csrValues)),
    cscColPtrSha256: sha256(uint32le(cscColPtr)),
    cscRowIdxSha256: sha256(uint32le(cscRowIdx)),
    cscValuesSha256: sha256(float32le(cscValues)),
  };
  const matrixBody = {
    schema: 'atlas.bm25-sparse-matrices.v1',
    rows: rowCount,
    columns: vocabularySize,
    nonzeroCount: csrColIdx.length,
    indexDtype: 'uint32le',
    valueDtype: 'float32le',
    indexBase: 0,
    csr: { rowPtr: csrRowPtr, colIdx: csrColIdx, values: csrValues },
    csc: { colPtr: cscColPtr, rowIdx: cscRowIdx, values: cscValues },
    checksums: checksumBytes,
  };
  return {
    ...matrixBody,
    matrixSha256: `sha256:${sha256(JSON.stringify(matrixBody))}`,
  };
}

function validateSparseMatrices(receipt) {
  const matrix = receipt.sparseMatrix;
  if (!matrix || matrix.schema !== 'atlas.bm25-sparse-matrices.v1'
    || matrix.rows !== receipt.documents.length || matrix.columns !== receipt.vocabularySize
    || matrix.indexDtype !== 'uint32le' || matrix.valueDtype !== 'float32le' || matrix.indexBase !== 0) {
    throw new Error('BM25_SPARSE_MATRIX_CONTRACT_INVALID');
  }
  const expected = buildSparseMatrices(receipt.documents, receipt.vocabularySize);
  if (JSON.stringify(matrix) !== JSON.stringify(expected)) throw new Error('BM25_SPARSE_MATRIX_CHECKSUM_MISMATCH');
}

const bm25ShardDigest = (shard) => {
  const { shardSha256: _shardSha256, ...body } = shard;
  return `sha256:${sha256(JSON.stringify(body))}`;
};

/** Map a captured source shard to local TF/DF statistics without retaining source text. */
export function mapBm25CorpusShardV1(documents, { shardId, tokenizerRevision = TOKENIZER_REVISION } = {}) {
  if (typeof shardId !== 'string' || !shardId.trim()) throw new Error('BM25_SHARD_ID_REQUIRED');
  if (tokenizerRevision !== TOKENIZER_REVISION) throw new Error('BM25_TOKENIZER_REVISION_UNSUPPORTED');
  const validatedRows = validateDocuments(documents);
  const workspaceRevisions = new Set(validatedRows.map((row) => row.workspaceRevision));
  if (workspaceRevisions.size !== 1) throw new Error('BM25_WORKSPACE_REVISION_MISMATCH');
  const localDf = new Map();
  const mappedRows = validatedRows.map((row) => {
    const termFrequencies = [...row.termFrequency.entries()]
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([term, frequency]) => ({ term, frequency }));
    for (const { term } of termFrequencies) localDf.set(term, (localDf.get(term) ?? 0) + 1);
    return {
      candidateId: row.candidateId,
      sourceRef: row.sourceRef,
      sourceRevision: row.sourceRevision,
      workspaceRevision: row.workspaceRevision,
      byteStart: row.byteStart,
      byteEnd: row.byteEnd,
      ordinal: row.ordinal,
      contentSha256: row.contentSha256,
      sourceBytesSha256: row.sourceBytesSha256,
      documentLength: row.documentLength,
      termFrequencies,
    };
  }).sort((left, right) => left.ordinal - right.ordinal);
  const body = {
    schema: 'atlas.bm25-map-shard.v1',
    shardId,
    tokenizerRevision,
    workspaceRevision: [...workspaceRevisions][0],
    corpusDocumentCount: mappedRows.length,
    totalDocumentLength: mappedRows.reduce((sum, row) => sum + row.documentLength, 0),
    documentFrequency: [...localDf.entries()].sort(([left], [right]) => left.localeCompare(right))
      .map(([term, df]) => ({ term, df })),
    documents: mappedRows,
  };
  return { ...body, shardSha256: bm25ShardDigest(body) };
}

function validateMappedShard(shard) {
  if (!shard || shard.schema !== 'atlas.bm25-map-shard.v1'
    || typeof shard.shardId !== 'string' || !shard.shardId.trim()
    || shard.tokenizerRevision !== TOKENIZER_REVISION
    || typeof shard.workspaceRevision !== 'string' || !SHA256_REVISION.test(shard.workspaceRevision)
    || !Array.isArray(shard.documents) || shard.documents.length === 0
    || shard.corpusDocumentCount !== shard.documents.length
    || !Array.isArray(shard.documentFrequency)
    || shard.shardSha256 !== bm25ShardDigest(shard)) {
    throw new Error('BM25_MAP_SHARD_INVALID');
  }
  const computedDf = new Map();
  let documentLengthSum = 0;
  const shardOrdinals = new Set();
  for (const row of shard.documents) {
    if (!row || typeof row.candidateId !== 'string' || !row.candidateId.trim()
      || typeof row.sourceRef !== 'string' || !row.sourceRef.trim()
      || typeof row.sourceRevision !== 'string' || !SHA256_REVISION.test(row.sourceRevision)
      || typeof row.workspaceRevision !== 'string' || !SHA256_REVISION.test(row.workspaceRevision)
      || row.workspaceRevision !== shard.workspaceRevision
      || !Number.isSafeInteger(row.ordinal) || row.ordinal < 0 || shardOrdinals.has(row.ordinal)
      || !Number.isSafeInteger(row.byteStart) || row.byteStart < 0
      || !Number.isSafeInteger(row.byteEnd) || row.byteEnd <= row.byteStart
      || !/^[a-f0-9]{64}$/i.test(row.contentSha256 ?? '')
      || !/^[a-f0-9]{64}$/i.test(row.sourceBytesSha256 ?? '')
      || row.sourceRevision !== `sha256:${row.sourceBytesSha256}`
      || !Number.isSafeInteger(row.documentLength) || row.documentLength < 0
      || !Array.isArray(row.termFrequencies)) {
      throw new Error('BM25_MAP_ROW_INVALID');
    }
    shardOrdinals.add(row.ordinal);
    let tfSum = 0;
    let previousTerm = null;
    for (const entry of row.termFrequencies) {
      if (!entry || typeof entry.term !== 'string' || !entry.term
        || !Number.isSafeInteger(entry.frequency) || entry.frequency <= 0
        || (previousTerm !== null && previousTerm.localeCompare(entry.term) >= 0)) {
        throw new Error('BM25_MAP_TF_INVALID');
      }
      previousTerm = entry.term;
      tfSum += entry.frequency;
      computedDf.set(entry.term, (computedDf.get(entry.term) ?? 0) + 1);
    }
    if (tfSum !== row.documentLength) throw new Error('BM25_MAP_DOCUMENT_LENGTH_MISMATCH');
    documentLengthSum += row.documentLength;
  }
  const declaredDf = shard.documentFrequency.map(({ term, df }) => [term, df]);
  const actualDf = [...computedDf.entries()].sort(([left], [right]) => left.localeCompare(right));
  if (JSON.stringify(declaredDf) !== JSON.stringify(actualDf)
    || documentLengthSum !== shard.totalDocumentLength) {
    throw new Error('BM25_MAP_STATISTICS_MISMATCH');
  }
}

/** Reduce compatible source shards into one revision-scoped vocabulary and BM25 matrix. */
export function reduceBm25CorpusShardsV1(shards, { k1 = 1.2, b = 0.75 } = {}) {
  if (!Number.isFinite(k1) || k1 <= 0 || !Number.isFinite(b) || b < 0 || b > 1) {
    throw new Error('BM25_PARAMETERS_INVALID');
  }
  if (!Array.isArray(shards) || shards.length === 0) throw new Error('BM25_MAP_SHARDS_EMPTY');
  const shardIds = new Set();
  const workspaceRevisions = new Set();
  for (const shard of shards) {
    validateMappedShard(shard);
    if (shardIds.has(shard.shardId)) throw new Error('BM25_MAP_SHARD_ID_DUPLICATE');
    shardIds.add(shard.shardId);
    workspaceRevisions.add(shard.workspaceRevision);
  }
  if (workspaceRevisions.size !== 1) throw new Error('BM25_WORKSPACE_REVISION_MISMATCH');
  const rows = shards.flatMap((shard) => shard.documents)
    .sort((left, right) => left.ordinal - right.ordinal);
  const candidateIds = new Set();
  const ordinals = new Set();
  const sourceSpans = new Set();
  for (const row of rows) {
    if (candidateIds.has(row.candidateId)) throw new Error('BM25_CANDIDATE_ID_DUPLICATE');
    candidateIds.add(row.candidateId);
    if (ordinals.has(row.ordinal)) throw new Error('BM25_CANDIDATE_ORDINAL_DUPLICATE');
    ordinals.add(row.ordinal);
    const span = JSON.stringify([row.sourceRef, row.sourceRevision, row.byteStart, row.byteEnd]);
    if (sourceSpans.has(span)) throw new Error('BM25_SOURCE_SPAN_DUPLICATE');
    sourceSpans.add(span);
  }
  if (rows.some((row, ordinal) => row.ordinal !== ordinal)) throw new Error('BM25_CANDIDATE_ORDINAL_MAP_NOT_CONTIGUOUS');
  const corpusDocumentCount = rows.length;
  const totalDocumentLength = rows.reduce((sum, row) => sum + row.documentLength, 0);
  const averageDocumentLength = totalDocumentLength / corpusDocumentCount;
  const documentFrequency = new Map();
  for (const shard of shards) {
    for (const { term, df } of shard.documentFrequency) {
      documentFrequency.set(term, (documentFrequency.get(term) ?? 0) + df);
    }
  }
  const vocabulary = [...documentFrequency.keys()].sort((left, right) => left.localeCompare(right));
  if (vocabulary.length > 0xffff_ffff) throw new Error('BM25_VOCABULARY_TOO_LARGE');
  const termId = new Map(vocabulary.map((token, index) => [token, index + 1]));
  const idf = new Map(vocabulary.map((token) => {
    const df = documentFrequency.get(token);
    return [token, Math.log(1 + (corpusDocumentCount - df + 0.5) / (df + 0.5))];
  }));
  const orderedRowChecksum = sha256(JSON.stringify(rows.map((row) => [
    row.ordinal, row.candidateId, row.sourceRef, row.sourceRevision, row.workspaceRevision,
    row.byteStart, row.byteEnd, row.contentSha256,
  ])));
  const candidateOrdinalMapChecksum = sha256(JSON.stringify(rows.map((row) => ({
    candidateId: row.candidateId,
    ordinal: row.ordinal,
    sourceRef: row.sourceRef,
    sourceRevision: row.sourceRevision,
    workspaceRevision: row.workspaceRevision,
  }))));
  const docEntries = rows.map((row) => {
    const weights = row.termFrequencies.map(({ term, frequency }) => {
      const denominator = frequency + k1 * (1 - b + b * row.documentLength / Math.max(averageDocumentLength, 1));
      const score = idf.get(term) * frequency * (k1 + 1) / denominator;
      return { tokenId: termId.get(term), token: term, frequency, weight: score };
    }).sort((left, right) => left.tokenId - right.tokenId);
    return { ...row, weights };
  });
  const sparseMatrix = buildSparseMatrices(docEntries, vocabulary.length);
  const vocabularyRevision = `sha256:${sha256(JSON.stringify({
    tokenizerRevision: TOKENIZER_REVISION,
    vocabulary: vocabulary.map((token, index) => [index + 1, token, documentFrequency.get(token)]),
  }))}`;
  const weightingRevision = `sha256:${sha256(JSON.stringify({
    algorithm: 'bm25-v1', k1, b, averageDocumentLength,
    corpusDocumentCount,
    orderedRowChecksum,
    vocabularyRevision,
  }))}`;
  const mapShardReceipts = [...shards].sort((left, right) => left.shardId.localeCompare(right.shardId))
    .map((shard) => ({ shardId: shard.shardId, shardSha256: shard.shardSha256 }));
  const receiptBody = {
    schema: 'atlas.bm25-corpus-reference.v1',
    canonicalAuthority: false,
    writesPerformed: false,
    tokenizerRevision: TOKENIZER_REVISION,
    vocabularyRevision,
    weightingRevision,
    corpusDocumentCount,
    vocabularySize: vocabulary.length,
    averageDocumentLength,
    k1,
    b,
    orderedRowChecksum,
    candidateOrdinalMapChecksum,
    mapShardReceipts,
    sparseMatrix,
    vocabulary: vocabulary.map((token, index) => ({
      tokenId: index + 1,
      token,
      documentFrequency: documentFrequency.get(token),
      idf: idf.get(token),
    })),
    documents: docEntries,
  };
  return { ...receiptBody, receiptSha256: `sha256:${sha256(JSON.stringify(receiptBody))}` };
}

/**
 * Frozen CPU BM25 reference using an explicit deterministic vocabulary.
 * This is an evaluation owner; it does not write Qdrant or replace SearchRuntime.
 */
export function buildBm25CorpusReferenceV1(documents, { k1 = 1.2, b = 0.75 } = {}) {
  const shard = mapBm25CorpusShardV1(documents, { shardId: 'single-pass-reference' });
  return reduceBm25CorpusShardsV1([shard], { k1, b });
}

export function scoreBm25QueryV1(receipt, queryText) {
  return scoreBm25QueriesV1(receipt, [queryText])[0];
}

/** Validate the frozen index once for a bounded batch of diagnostic queries. */
export function scoreBm25QueriesV1(receipt, queries, { topK } = {}) {
  if (!Array.isArray(queries) || queries.length < 1 || queries.length > 500 ||
      queries.some(query => typeof query !== 'string' || query.length > 2000) ||
      (topK !== undefined && (!Number.isSafeInteger(topK) || topK < 1))) {
    throw new Error('BM25_QUERY_BATCH_INVALID');
  }
  if (receipt?.schema !== 'atlas.bm25-corpus-reference.v1' || !Array.isArray(receipt.documents)) {
    throw new Error('BM25_RECEIPT_INVALID');
  }
  const { receiptSha256, ...receiptBody } = receipt;
  if (receiptSha256 !== `sha256:${sha256(JSON.stringify(receiptBody))}`) {
    throw new Error('BM25_RECEIPT_CHECKSUM_MISMATCH');
  }
  validateSparseMatrices(receipt);
  const vocab = new Map(receipt.vocabulary.map((entry) => [entry.token, entry.tokenId - 1]));
  return queries.map(queryText => {
    const result = scoreValidatedBm25QueryV1(receipt, vocab, queryText);
    if (topK !== undefined) result.scores = result.scores.slice(0, topK);
    return result;
  });
}

function scoreValidatedBm25QueryV1(receipt, vocab, queryText) {
  const queryTf = new Map();
  for (const token of tokenizeCodeAwareBm25V1(queryText)) {
    if (vocab.has(token)) queryTf.set(token, (queryTf.get(token) ?? 0) + 1);
  }
  const rowScores = Array(receipt.documents.length).fill(0);
  for (const [token, frequency] of queryTf) {
    const col = vocab.get(token);
    const start = receipt.sparseMatrix.csc.colPtr[col];
    const end = receipt.sparseMatrix.csc.colPtr[col + 1];
    for (let index = start; index < end; index += 1) {
      rowScores[receipt.sparseMatrix.csc.rowIdx[index]] += receipt.sparseMatrix.csc.values[index] * frequency;
    }
  }
  const scores = receipt.documents.map((document, row) => ({
      ordinal: document.ordinal,
      candidateId: document.candidateId,
      sourceRef: document.sourceRef,
      sourceRevision: document.sourceRevision,
      workspaceRevision: document.workspaceRevision,
      byteStart: document.byteStart,
      byteEnd: document.byteEnd,
      score: rowScores[row],
    }));
  scores.sort((left, right) => right.score - left.score || left.ordinal - right.ordinal);
  return {
    schema: 'atlas.bm25-query-reference.v1',
    vocabularyRevision: receipt.vocabularyRevision,
    weightingRevision: receipt.weightingRevision,
    orderedRowChecksum: receipt.orderedRowChecksum,
    candidateOrdinalMapChecksum: receipt.candidateOrdinalMapChecksum,
    outOfVocabularyTerms: tokenizeCodeAwareBm25V1(queryText).filter((token) => !vocab.has(token)).length,
    scores,
  };
}
