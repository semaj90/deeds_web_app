import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';

import { materializeCandidateOrdinalMap } from '../features/canonical-candidate-v1.js';
import { buildSemanticCandidateSnapshotV1 } from './semantic-candidate-snapshot-v1.js';
import {
  normalizeAtlas8098BatchToDenseHitsV1,
  rankAtlas8098AndNormalizeDenseHitsV1,
  rankSemanticCandidateSnapshotOn8098V1,
} from './atlas-8098-dense-hit-adapter-v1.js';

const WS = `sha256:${'a'.repeat(64)}`;
const SNAPSHOT = `sha256:${'b'.repeat(64)}`;
const REPRESENTATION = 'eg2-semantic-768:fixture-r1';
const MATRIX = 'c'.repeat(64);
const QUERY = 'd'.repeat(64);

function ordinalDigest(ordinals: readonly number[]): string {
  const bytes = Buffer.allocUnsafe(ordinals.length * 4);
  ordinals.forEach((ordinal, index) => bytes.writeUInt32LE(ordinal, index * 4));
  return createHash('sha256').update(bytes).digest('hex');
}

function floatDigest(values: readonly number[]): string {
  const bytes = Buffer.allocUnsafe(values.length * 4);
  values.forEach((value, index) => bytes.writeFloatLE(value, index * 4));
  return createHash('sha256').update(bytes).digest('hex');
}

function mapFixture() {
  return materializeCandidateOrdinalMap({
    candidateSnapshotRevision: SNAPSHOT,
    workspaceRevision: WS,
    producerRevision: 'map-fixture:r1',
    candidates: ['a', 'b'].map((suffix) => ({
      canonicalId: `canonical:${suffix}`,
      packetKey: `packet:${suffix}`,
      sourceRef: `src/${suffix}.ts`,
      treeNodeId: `tree:${suffix}`,
      symbolVersionId: `symbol:${suffix}`,
      workspaceRevision: WS,
      sourceRevision: `source:${suffix}:r1`,
      graphRevision: 'graph:r1',
      semanticRevision: REPRESENTATION,
      degradedIdentity: false,
      evidenceRefs: [`evidence:${suffix}`],
      representationBindings: [{
        representationId: 'semantic_768' as const,
        family: 'EMBEDDINGGEMMA_MRL' as const,
        dimensions: 768,
        modelRevision: REPRESENTATION,
        projectionKind: 'NONE' as const,
        sourceRepresentationId: null,
        projectionRevision: null,
        normalized: true as const,
        available: true,
        availabilityReason: null,
      }],
    })),
  });
}

function response(ordinalMapChecksum: string) {
  const receiptBody = {
    schema: 'atlas.sparse-causal-cosine-batch-merge.v1',
    workspaceRevision: WS,
    representationRevision: REPRESENTATION,
    candidateOrdinalMapChecksum: ordinalMapChecksum,
    candidateOrdinalSequenceDigest: ordinalDigest([0, 1]),
    matrixDigest: MATRIX,
    queryDigest: QUERY,
    shape: [2, 768],
    candidateCount: 2,
    chunkCount: 1,
    chunkReceiptSha256: ['e'.repeat(64)],
    rows: [
      { rank: 1, candidateOrdinal: 1, rowIndex: 1, cosineScore: 0.91 },
      { rank: 2, candidateOrdinal: 0, rowIndex: 0, cosineScore: 0.82 },
    ],
    canonicalAuthority: false,
    logicalLaneVote: 'NONE',
  };
  return {
    ...receiptBody,
    status: 'NUMERICAL_RANK_PROPOSAL_ONLY',
    executionBackend: 'NUMPY_CPU_ORACLE',
    limit: 2,
    receiptSha256: createHash('sha256').update(JSON.stringify(receiptBody)).digest('hex'),
    writes: { postgres: false, qdrant: false, valkey: false },
    chunks: [{
      receiptSha256: 'e'.repeat(64),
      matrixDigest: MATRIX,
      candidateOrdinalSequenceDigest: ordinalDigest([0, 1]),
      rowCount: 2,
    }],
  };
}

function snapshotFixture() {
  const ordinalMap = mapFixture();
  const first = Array(768).fill(0);
  first[0] = 1;
  const second = Array(768).fill(0);
  second[1] = 1;
  const snapshot = buildSemanticCandidateSnapshotV1({
    ordinalMap,
    representationRevision: REPRESENTATION,
    rows: [first, second].map((vector, index) => ({
      candidateOrdinal: index,
      canonicalId: `canonical:${index === 0 ? 'a' : 'b'}`,
      packetKey: `packet:${index === 0 ? 'a' : 'b'}`,
      sourceRef: `src/${index === 0 ? 'a' : 'b'}.ts`,
      sourceRevision: `source:${index === 0 ? 'a' : 'b'}:r1`,
      chunkRowId: `chunk-row-${index}`,
      embeddingDigest: `embedding:${index}`,
      vector,
    })),
  });
  return { ordinalMap, snapshot, first };
}

function rehashResponse(value: ReturnType<typeof response>) {
  const { status: _status, executionBackend: _backend, limit: _limit, receiptSha256: _sha, writes: _writes, chunks: _chunks, ...receiptBody } = value;
  return { ...value, receiptSha256: createHash('sha256').update(JSON.stringify(receiptBody)).digest('hex') };
}

describe('atlas-8098-dense-hit-adapter-v1', () => {
  it('resolves proposal scores through the sealed map and existing dense normalizer', () => {
    const ordinalMap = mapFixture();
    const result = normalizeAtlas8098BatchToDenseHitsV1({
      response: response(ordinalMap.ordinalMapChecksum),
      ordinalMap,
      expectedCandidateOrdinals: [0, 1],
      expectedMatrixDigest: MATRIX,
      expectedQueryDigest: QUERY,
      expectedRepresentationRevision: REPRESENTATION,
      producerRevision: '8098-adapter:test-r1',
    });

    expect(result.hits.map((hit) => [hit.candidateOrdinal, hit.rank, hit.score, hit.executor])).toEqual([
      [1, 1, 0.91, 'ATLAS_8098_CPU'],
      [0, 2, 0.82, 'ATLAS_8098_CPU'],
    ]);
    expect(result.normalizationReceipt).toMatchObject({
      ordinalMapChecksum: ordinalMap.ordinalMapChecksum,
      rejectedHitCount: 0,
      rankingMutationPerformed: false,
    });
    expect(result.canonicalAuthority).toBe(false);
    expect(result.logicalLaneVote).toBe('NONE');
  });

  it('rejects echoed map, sequence, matrix, and representation mismatches', () => {
    const ordinalMap = mapFixture();
    const input = {
      response: response(ordinalMap.ordinalMapChecksum),
      ordinalMap,
      expectedCandidateOrdinals: [0, 1],
      expectedMatrixDigest: MATRIX,
      expectedQueryDigest: QUERY,
      expectedRepresentationRevision: REPRESENTATION,
      producerRevision: '8098-adapter:test-r1',
    };
    expect(() => normalizeAtlas8098BatchToDenseHitsV1({
      ...input, response: { ...input.response, candidateOrdinalMapChecksum: '9'.repeat(64) },
    })).toThrow('ATLAS_8098_ORDINAL_MAP_CHECKSUM_MISMATCH');
    expect(() => normalizeAtlas8098BatchToDenseHitsV1({
      ...input, response: { ...input.response, candidateOrdinalSequenceDigest: '9'.repeat(64) },
    })).toThrow('ATLAS_8098_ORDINAL_SEQUENCE_DIGEST_MISMATCH');
    expect(() => normalizeAtlas8098BatchToDenseHitsV1({
      ...input, response: { ...input.response, matrixDigest: '9'.repeat(64) },
    })).toThrow('ATLAS_8098_MATRIX_DIGEST_MISMATCH');
    expect(() => normalizeAtlas8098BatchToDenseHitsV1({
      ...input, response: { ...input.response, representationRevision: 'stale:r0' },
    })).toThrow('ATLAS_8098_REPRESENTATION_REVISION_MISMATCH');
  });

  it('recomputes the batch receipt and enforces Top-K, chunk counts, and stable rank order', () => {
    const ordinalMap = mapFixture();
    const input = {
      response: response(ordinalMap.ordinalMapChecksum),
      ordinalMap,
      expectedCandidateOrdinals: [0, 1],
      expectedMatrixDigest: MATRIX,
      expectedQueryDigest: QUERY,
      expectedRepresentationRevision: REPRESENTATION,
      producerRevision: '8098-adapter:test-r1',
    };
    expect(() => normalizeAtlas8098BatchToDenseHitsV1({
      ...input, response: { ...input.response, receiptSha256: '9'.repeat(64) },
    })).toThrow('ATLAS_8098_BATCH_RECEIPT_CHECKSUM_MISMATCH');
    expect(() => normalizeAtlas8098BatchToDenseHitsV1({
      ...input, response: { ...input.response, chunkCount: 2 },
    })).toThrow('ATLAS_8098_CHUNK_RECEIPT_COUNT_MISMATCH');

    const unsorted = rehashResponse({
      ...input.response,
      rows: [
        { rank: 1, candidateOrdinal: 1, rowIndex: 1, cosineScore: 0.82 },
        { rank: 2, candidateOrdinal: 0, rowIndex: 0, cosineScore: 0.91 },
      ],
    });
    expect(() => normalizeAtlas8098BatchToDenseHitsV1({ ...input, response: unsorted }))
      .toThrow('ATLAS_8098_RESPONSE_RANK_ORDER_MISMATCH');
  });

  it('executes the 8098 client and resolves the response through the sealed map', async () => {
    const ordinalMap = mapFixture();
    const first = Array(768).fill(0);
    first[0] = 1;
    const second = Array(768).fill(0);
    second[1] = 1;
    const features = [first, second];
    const query = first;
    const fetchImpl = async () => new Response(JSON.stringify({
      schema: 'atlas.sparse-causal-cosine-rank.v1',
      status: 'NUMERICAL_RANK_PROPOSAL_ONLY',
      executionBackend: 'NUMPY_CPU_ORACLE',
      mode: 'eligibility_masked',
      causalMask: false,
      workspaceRevision: WS,
      representationRevision: REPRESENTATION,
      shape: [2, 768],
      dtype: 'float32',
      matrixDigest: floatDigest(features.flat()),
      candidateOrdinalMapChecksum: ordinalMap.ordinalMapChecksum,
      candidateOrdinalSequenceDigest: ordinalDigest([0, 1]),
      queryNormalization: 'L2_NORMALIZE_V1',
      queryDigest: floatDigest(query),
      receiptSha256: 'f'.repeat(64),
      stableTieOrder: 'cosine_desc_then_candidate_ordinal_asc',
      feedforwardApplied: false,
      temperature: 1,
      rowCount: 2,
      dimension: 768,
      denseAttentionBytes: 0,
      maskChecksum: '1'.repeat(64),
      weightsChecksum: null,
      outputChecksum: '2'.repeat(64),
      rows: [
        { rank: 1, candidateOrdinal: 0, rowIndex: 0, cosineScore: 1 },
        { rank: 2, candidateOrdinal: 1, rowIndex: 1, cosineScore: 0 },
      ],
      canonicalAuthority: false,
      logicalLaneVote: 'NONE',
      writes: { postgres: false, qdrant: false, valkey: false },
    }), { status: 200, headers: { 'content-type': 'application/json' } });

    const result = await rankAtlas8098AndNormalizeDenseHitsV1({
      request: {
        features,
        query,
        validityMask: [1, 1],
        mode: 'eligibility_masked',
        workspaceRevision: WS,
        representationRevision: REPRESENTATION,
        candidateOrdinals: [0, 1],
        candidateOrdinalMapChecksum: ordinalMap.ordinalMapChecksum,
        dtype: 'float32',
        queryNormalization: 'L2_NORMALIZE_V1',
        limit: 2,
      },
      ordinalMap,
      producerRevision: '8098-live-call-fixture:r1',
      clientOptions: { baseUrl: 'http://fixture.invalid', fetchImpl },
    });

    expect(result.hits.map((hit) => [hit.candidateOrdinal, hit.rank, hit.score])).toEqual([
      [0, 1, 1], [1, 2, 0],
    ]);
    expect(result).toMatchObject({ canonicalAuthority: false, logicalLaneVote: 'NONE', writesPerformed: false });
  });

  it('rejects stale representation bindings before sending the 8098 request', async () => {
    const ordinalMap = mapFixture();
    let fetchCalls = 0;
    const vector = Array(768).fill(0);
    vector[0] = 1;
    await expect(rankAtlas8098AndNormalizeDenseHitsV1({
      request: {
        features: [vector],
        query: vector,
        validityMask: [1],
        mode: 'eligibility_masked',
        workspaceRevision: WS,
        representationRevision: 'stale:representation',
        candidateOrdinals: [0],
        candidateOrdinalMapChecksum: ordinalMap.ordinalMapChecksum,
        dtype: 'float32',
        queryNormalization: 'L2_NORMALIZE_V1',
        limit: 1,
      },
      ordinalMap,
      producerRevision: '8098-preflight-fixture:r1',
      clientOptions: {
        baseUrl: 'http://fixture.invalid',
        fetchImpl: async () => {
          fetchCalls++;
          throw new Error('must not send a stale row');
        },
      },
    })).rejects.toThrow('ATLAS_8098_CANDIDATE_REPRESENTATION_MISMATCH:0');
    expect(fetchCalls).toBe(0);
  });

  it('builds the 8098 request from a checksum-verified semantic snapshot and sealed ordinal map', async () => {
    const { ordinalMap, snapshot, first } = snapshotFixture();
    let sentBody: Record<string, unknown> | undefined;
    const fetchImpl = async (_url: string | URL | Request, init?: RequestInit) => {
      sentBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      const features = sentBody.features as number[][];
      const query = sentBody.query as number[];
      const ordinals = sentBody.candidateOrdinals as number[];
      return new Response(JSON.stringify({
        schema: 'atlas.sparse-causal-cosine-rank.v1',
        status: 'NUMERICAL_RANK_PROPOSAL_ONLY',
        executionBackend: 'NUMPY_CPU_ORACLE',
        mode: 'eligibility_masked',
        causalMask: false,
        workspaceRevision: WS,
        representationRevision: REPRESENTATION,
        shape: [features.length, 768],
        dtype: 'float32',
        matrixDigest: floatDigest(features.flat()),
        candidateOrdinalMapChecksum: ordinalMap.ordinalMapChecksum,
        candidateOrdinalSequenceDigest: ordinalDigest(ordinals),
        queryNormalization: 'L2_NORMALIZE_V1',
        queryDigest: floatDigest(query),
        receiptSha256: 'f'.repeat(64),
        stableTieOrder: 'cosine_desc_then_candidate_ordinal_asc',
        feedforwardApplied: false,
        temperature: 1,
        rowCount: features.length,
        dimension: 768,
        denseAttentionBytes: 0,
        maskChecksum: '1'.repeat(64),
        weightsChecksum: null,
        outputChecksum: '2'.repeat(64),
        rows: [
          { rank: 1, candidateOrdinal: 0, rowIndex: 0, cosineScore: 1 },
          { rank: 2, candidateOrdinal: 1, rowIndex: 1, cosineScore: 0 },
        ],
        canonicalAuthority: false,
        logicalLaneVote: 'NONE',
        writes: { postgres: false, qdrant: false, valkey: false },
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    };

    const result = await rankSemanticCandidateSnapshotOn8098V1({
      snapshot,
      ordinalMap,
      query: first,
      limit: 2,
      producerRevision: '8098-semantic-snapshot-fixture:r1',
      clientOptions: { baseUrl: 'http://fixture.invalid', fetchImpl },
    });

    expect(sentBody).toMatchObject({
      features: snapshot.rows.map((row) => row.vector),
      candidateOrdinals: [0, 1],
      candidateOrdinalMapChecksum: ordinalMap.ordinalMapChecksum,
      workspaceRevision: WS,
      representationRevision: REPRESENTATION,
      preferGpu: false,
    });
    expect(result.hits.map((hit) => [hit.candidateOrdinal, hit.rank, hit.score])).toEqual([[0, 1, 1], [1, 2, 0]]);
    expect(result).toMatchObject({ canonicalAuthority: false, logicalLaneVote: 'NONE', writesPerformed: false });
  });

  it('refuses a semantic snapshot whose matrix no longer matches its receipt before HTTP', async () => {
    const { ordinalMap, snapshot, first } = snapshotFixture();
    let fetchCalls = 0;
    const altered = structuredClone(snapshot);
    altered.rows[0]!.vector[0] = 0.5;

    await expect(rankSemanticCandidateSnapshotOn8098V1({
      snapshot: altered,
      ordinalMap,
      query: first,
      limit: 2,
      producerRevision: '8098-semantic-snapshot-fixture:r1',
      clientOptions: {
        baseUrl: 'http://fixture.invalid',
        fetchImpl: async () => {
          fetchCalls += 1;
          throw new Error('tampered snapshot must not be sent');
        },
      },
    })).rejects.toThrow('SEMANTIC_CANDIDATE_SNAPSHOT_CHECKSUM_MISMATCH');
    expect(fetchCalls).toBe(0);
  });
});
