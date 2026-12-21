import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import {
  buildBm25CorpusReferenceV1,
  mapBm25CorpusShardV1,
  reduceBm25CorpusShardsV1,
  scoreBm25QueryV1,
  scoreBm25QueriesV1,
  tokenizeCodeAwareBm25V1,
} from './bm25-corpus-reference-v1.mjs';

const rev = (n) => `sha256:${String(n).repeat(64)}`;
const digest = (text) => createHash('sha256').update(text).digest('hex');
const reseal = (receipt) => {
  const { receiptSha256: _receiptSha256, ...body } = receipt;
  return { ...body, receiptSha256: `sha256:${digest(JSON.stringify(body))}` };
};
const resealShard = (shard) => {
  const { shardSha256: _shardSha256, ...body } = shard;
  return { ...body, shardSha256: `sha256:${digest(JSON.stringify(body))}` };
};
const workspaceRevision = rev(9);
const docs = [
  ...[
    ['candidate:a', 'QdrantSearchClient searches qdrant semantic vectors', rev(1)],
    ['candidate:b', 'QdrantSearchClient', rev(2)],
    ['candidate:c', 'unrelated database transaction', rev(3)],
  ].map(([candidateId, text], index) => ({
    candidateId,
    sourceRef: `fixture://repo/${candidateId}.ts`,
    sourceRevision: `sha256:${digest(text)}`,
    workspaceRevision,
    byteStart: 0,
    byteEnd: Buffer.byteLength(text),
    contentSha256: digest(text),
    sourceBytes: Buffer.from(text, 'utf8'),
    text,
    ordinal: index,
  })),
];

test('BM25 tokenizer preserves exact identifiers and adds code-aware parts', () => {
  assert.deepEqual(tokenizeCodeAwareBm25V1('QdrantSearchClient'), [
    'qdrantsearchclient', 'qdrant', 'search', 'client',
  ]);
  assert.deepEqual(tokenizeCodeAwareBm25V1('src/atlas/search_runtime.ts resolve_task_id'), [
    'src', 'src', 'atlas', 'atlas', 'search_runtime.ts', 'search', 'runtime', 'ts',
    'resolve_task_id', 'resolve', 'task', 'id',
  ]);
});

test('BM25 corpus uses deterministic explicit vocabulary and length-normalized scoring', () => {
  const receipt = buildBm25CorpusReferenceV1(docs);
  const replay = buildBm25CorpusReferenceV1([...docs].reverse());
  assert.equal(receipt.vocabularyRevision, replay.vocabularyRevision);
  assert.equal(receipt.weightingRevision, replay.weightingRevision);
  assert.equal(receipt.orderedRowChecksum, replay.orderedRowChecksum);
  assert.equal(receipt.candidateOrdinalMapChecksum, replay.candidateOrdinalMapChecksum);
  assert.equal(receipt.sparseMatrix.matrixSha256, replay.sparseMatrix.matrixSha256);
  assert.equal(receipt.sparseMatrix.rows, docs.length);
  assert.equal(receipt.sparseMatrix.columns, receipt.vocabularySize);
  assert.equal(receipt.sparseMatrix.csr.rowPtr.length, docs.length + 1);
  assert.equal(receipt.sparseMatrix.csr.colIdx.length, receipt.sparseMatrix.nonzeroCount);
  assert.deepEqual(receipt.sparseMatrix.csr.colIdx, receipt.sparseMatrix.csc.rowIdx
    .map((row, i) => [receipt.sparseMatrix.csc.colPtr.findIndex((ptr, col) => col < receipt.vocabularySize && ptr <= i && receipt.sparseMatrix.csc.colPtr[col + 1] > i), row])
    .sort((a, b) => a[1] - b[1] || a[0] - b[0])
    .map(([col]) => col));
  assert.equal(receipt.sparseMatrix.indexDtype, 'uint32le');
  assert.equal(receipt.sparseMatrix.valueDtype, 'float32le');
  assert.equal(receipt.canonicalAuthority, false);
  assert.equal(receipt.writesPerformed, false);
  const ranked = scoreBm25QueryV1(receipt, 'QdrantSearchClient');
  assert.equal(ranked.scores[0].candidateId, 'candidate:b');
  assert.equal(ranked.scores[0].sourceRef, 'fixture://repo/candidate:b.ts');
  assert.equal(ranked.scores[0].workspaceRevision, workspaceRevision);
  assert.equal(ranked.scores[0].ordinal, 1);
  assert.equal(ranked.candidateOrdinalMapChecksum, receipt.candidateOrdinalMapChecksum);
  assert.equal(ranked.scores[0].byteStart, 0);
  assert.ok(ranked.scores[0].score > ranked.scores[1].score);
});

test('sharded BM25 map/reduce matches single-pass output and rejects incompatible shards', () => {
  const shards = [
    mapBm25CorpusShardV1(docs.slice(0, 1), { shardId: 'map-02' }),
    mapBm25CorpusShardV1(docs.slice(1), { shardId: 'map-01' }),
  ];
  const reduced = reduceBm25CorpusShardsV1(shards);
  const singlePass = buildBm25CorpusReferenceV1(docs);
  assert.equal(reduced.vocabularyRevision, singlePass.vocabularyRevision);
  assert.equal(reduced.weightingRevision, singlePass.weightingRevision);
  assert.equal(reduced.orderedRowChecksum, singlePass.orderedRowChecksum);
  assert.equal(reduced.candidateOrdinalMapChecksum, singlePass.candidateOrdinalMapChecksum);
  assert.equal(reduced.sparseMatrix.matrixSha256, singlePass.sparseMatrix.matrixSha256);
  assert.deepEqual(reduced.mapShardReceipts.map((entry) => entry.shardId), ['map-01', 'map-02']);
  assert.deepEqual(
    scoreBm25QueryV1(reduced, 'QdrantSearchClient').scores.map((row) => row.candidateId),
    scoreBm25QueryV1(singlePass, 'QdrantSearchClient').scores.map((row) => row.candidateId),
  );
  assert.throws(() => mapBm25CorpusShardV1(docs.slice(0, 1), { shardId: 'bad', tokenizerRevision: 'other' }), /BM25_TOKENIZER_REVISION_UNSUPPORTED/);
  assert.throws(() => reduceBm25CorpusShardsV1([shards[0], shards[0]]), /BM25_MAP_SHARD_ID_DUPLICATE/);
  const mixedWorkspace = mapBm25CorpusShardV1([{ ...docs[2], workspaceRevision: rev(8) }], { shardId: 'mixed' });
  assert.throws(() => reduceBm25CorpusShardsV1([shards[0], mixedWorkspace]), /BM25_WORKSPACE_REVISION_MISMATCH/);
  const duplicateSpan = mapBm25CorpusShardV1([{ ...docs[0], candidateId: 'candidate:alias', ordinal: 3 }], { shardId: 'alias' });
  assert.throws(() => reduceBm25CorpusShardsV1([shards[0], duplicateSpan]), /BM25_SOURCE_SPAN_DUPLICATE/);
  const duplicateOrdinal = mapBm25CorpusShardV1([{ ...docs[0], candidateId: 'candidate:other.ts' }], { shardId: 'ordinal-duplicate' });
  assert.throws(() => reduceBm25CorpusShardsV1([shards[0], duplicateOrdinal]), /BM25_CANDIDATE_ORDINAL_DUPLICATE/);
  const ordinalGap = mapBm25CorpusShardV1([{ ...docs[2], ordinal: 4 }], { shardId: 'ordinal-gap' });
  assert.throws(() => reduceBm25CorpusShardsV1([shards[0], ordinalGap]), /BM25_CANDIDATE_ORDINAL_MAP_NOT_CONTIGUOUS/);
  const invalidDf = resealShard({
    ...shards[0],
    documentFrequency: shards[0].documentFrequency.map((entry, index) => index === 0 ? { ...entry, df: entry.df + 1 } : entry),
  });
  assert.throws(() => reduceBm25CorpusShardsV1([invalidDf]), /BM25_MAP_STATISTICS_MISMATCH/);
});

test('BM25 corpus rejects incomplete or mismatched source identity', () => {
  assert.throws(() => buildBm25CorpusReferenceV1([]), /BM25_CORPUS_EMPTY/);
  assert.throws(() => buildBm25CorpusReferenceV1([{ ...docs[0], sourceRevision: 'workspace:old' }]), /BM25_DOCUMENT_IDENTITY_INVALID/);
  assert.throws(() => buildBm25CorpusReferenceV1([{ ...docs[0], workspaceRevision: 'workspace:old' }]), /BM25_DOCUMENT_IDENTITY_INVALID/);
  assert.throws(() => buildBm25CorpusReferenceV1([{ ...docs[0], sourceRef: '' }]), /BM25_DOCUMENT_IDENTITY_INVALID/);
  assert.throws(() => buildBm25CorpusReferenceV1([{ ...docs[0], ordinal: -1 }]), /BM25_DOCUMENT_IDENTITY_INVALID/);
  assert.throws(() => buildBm25CorpusReferenceV1([{ ...docs[0], contentSha256: '0'.repeat(64) }]), /BM25_CONTENT_CHECKSUM_MISMATCH/);
  assert.throws(() => buildBm25CorpusReferenceV1([{ ...docs[0], byteEnd: docs[0].byteEnd + 1 }]), /BM25_CONTENT_CHECKSUM_MISMATCH/);
  assert.throws(() => buildBm25CorpusReferenceV1([{ ...docs[0], sourceBytes: Buffer.from('different source') }]), /BM25_CONTENT_CHECKSUM_MISMATCH/);
  assert.throws(() => buildBm25CorpusReferenceV1([{ ...docs[0], sourceRevision: rev(1) }]), /BM25_CONTENT_CHECKSUM_MISMATCH/);
  assert.throws(() => buildBm25CorpusReferenceV1([{ ...docs[0], byteStart: 1, byteEnd: docs[0].byteEnd + 1 }]), /BM25_CONTENT_CHECKSUM_MISMATCH/);
  assert.throws(() => buildBm25CorpusReferenceV1([
    docs[0], { ...docs[0], candidateId: 'candidate:alias' },
  ]), /BM25_SOURCE_SPAN_DUPLICATE/);
  assert.throws(() => buildBm25CorpusReferenceV1([
    docs[0], { ...docs[1], workspaceRevision: rev(8) },
  ]), /BM25_WORKSPACE_REVISION_MISMATCH/);
  assert.throws(() => buildBm25CorpusReferenceV1([docs[0], docs[0]]), /BM25_CANDIDATE_ID_DUPLICATE/);
});

test('BM25 query refuses tampered receipt contents', () => {
  const receipt = buildBm25CorpusReferenceV1(docs);
  const tampered = { ...receipt, documents: receipt.documents.slice(1) };
  assert.throws(() => scoreBm25QueryV1(tampered, 'QdrantSearchClient'), /BM25_RECEIPT_CHECKSUM_MISMATCH/);
  const sparseTampered = reseal({
    ...receipt,
    sparseMatrix: {
      ...receipt.sparseMatrix,
      csc: { ...receipt.sparseMatrix.csc, values: receipt.sparseMatrix.csc.values.slice(1) },
    },
  });
  assert.throws(() => scoreBm25QueryV1(sparseTampered, 'QdrantSearchClient'), /BM25_SPARSE_MATRIX_CHECKSUM_MISMATCH/);
});

test('bounded query batches match individual scores and reject invalid input', () => {
  const receipt = buildBm25CorpusReferenceV1(docs);
  const queries = ['QdrantSearchClient', 'source revision'];
  const batch = scoreBm25QueriesV1(receipt, queries, { topK: 2 });
  assert.deepEqual(batch, queries.map(q => ({ ...scoreBm25QueryV1(receipt, q),
    scores: scoreBm25QueryV1(receipt, q).scores.slice(0, 2) })));
  assert.throws(() => scoreBm25QueriesV1(receipt, []), /BM25_QUERY_BATCH_INVALID/);
  assert.throws(() => scoreBm25QueriesV1(receipt, queries, { topK: 0 }), /BM25_QUERY_BATCH_INVALID/);
  assert.throws(() => scoreBm25QueriesV1({ ...receipt, documents: [] }, queries), /CHECKSUM_MISMATCH/);
});
