import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { adaptGanLineageReadinessV1, adaptGanEg2RepresentationReadinessV1 } from './gan-lineage-readiness-adapter-v1.mjs';

function v3(overrides = {}) {
  const receipt = {
    schema: 'atlas.mapreduce-chunk-readiness-receipt.v3',
    status: 'READINESS_REPLAY_COMPLETE',
    candidateCount: 127,
    chunkCount: 1520,
    currentSemanticOwner: {
      table: 'codebase_chunk_index',
      column: 'content_embedding_768',
      storageType: 'vector(768)',
    },
    measured: {
      packetStates: { PACKET_REVISION_QUALIFIED: 1520 },
      chunkStates: { CHUNK_REVISION_QUALIFIED: 1520 },
      semantic768PhysicalStates: { MISSING: 1520 },
      semantic768QualityStates: { MISSING: 1520 },
      semanticRepresentationBindingStates: { UNQUALIFIED_OR_INCOMPLETE: 1520 },
      summaryStates: { MISSING: 1520 },
      summarySemanticStates: { MISSING: 1338, UNBOUND: 182 },
      exactSourceFileDigestRows: 1520,
      currentSourceBytesMatchRows: 1520,
      currentSourceFilesRehashed: 127,
    },
    writes: { postgres: 0, qdrant: 0, valkey: 0, rabbitmq: 0, neo4j: 0, graphify: 0 },
    canonicalAuthority: false,
    receiptChecksum: null,
    ...overrides,
  };
  receipt.receiptChecksum = `sha256:${createHash('sha256').update(JSON.stringify(receipt)).digest('hex')}`;
  return receipt;
}

test('accepts a complete v3 exact-lineage receipt while preserving missing semantic state', () => {
  const adapted = adaptGanLineageReadinessV1(v3());
  assert.equal(adapted?.receiptVersion, 'v3');
  assert.equal(adapted?.chunkCount, 1520);
  assert.deepEqual(adapted?.chunkStates, { CHUNK_REVISION_QUALIFIED: 1520 });
  assert.deepEqual(adapted?.semantic768, { MISSING: 1520 });
  assert.deepEqual(adapted?.semanticRepresentationBinding, { UNQUALIFIED_OR_INCOMPLETE: 1520 });
});

test('rejects a v3 receipt with a different semantic storage owner', () => {
  const receipt = v3({ currentSemanticOwner: { table: 'codebase_chunk_index', column: 'content_embedding', storageType: 'halfvec(768)' } });
  assert.equal(adaptGanLineageReadinessV1(receipt), null);
});

test('rejects incomplete source-byte or chunk counts', () => {
  const receipt = v3();
  receipt.measured.currentSourceBytesMatchRows = 1519;
  assert.equal(adaptGanLineageReadinessV1(receipt), null);
});

test('rejects any receipt reporting datastore or projection writes', () => {
  const receipt = v3();
  receipt.writes.valkey = 1;
  assert.equal(adaptGanLineageReadinessV1(receipt), null);
});

test('rejects a V3 receipt whose internal checksum was not recomputed after tampering', () => {
  const receipt = v3();
  receipt.measured.semantic768PhysicalStates.MISSING = 0;
  assert.equal(adaptGanLineageReadinessV1(receipt), null);
});

test('rejects empty v2 lineage receipts with zero chunks or empty chunkStates', () => {
  assert.equal(adaptGanLineageReadinessV1({
    schema: 'atlas.mapreduce-chunk-readiness-receipt.v2',
    canonicalAuthority: false,
    candidateCount: 0,
    chunkCount: 0,
    writes: { postgres: 0, qdrant: 0, valkey: 0, rabbitmq: 0, neo4j: 0, graphify: 0 },
    measured: { inputConserved: true, chunkStates: {}, packetStates: {} },
  }), null);
});

test('rejects positive v2 counts when state maps do not conserve the chunk population', () => {
  const receipt = {
    schema: 'atlas.mapreduce-chunk-readiness-receipt.v2',
    candidateCount: 2,
    chunkCount: 4,
    measured: {
      inputConserved: true,
      chunkStates: { CHUNK_REVISION_QUALIFIED: 3 },
      packetStates: { PACKET_REVISION_QUALIFIED: 4 },
    },
    writes: { postgres: 0, qdrant: 0, valkey: 0, rabbitmq: 0, neo4j: 0, graphify: 0 },
    canonicalAuthority: false,
  };
  assert.equal(adaptGanLineageReadinessV1(receipt), null);
  receipt.measured.chunkStates.CHUNK_REVISION_QUALIFIED = 4;
  receipt.measured.packetStates.PACKET_REVISION_QUALIFIED = 3;
  assert.equal(adaptGanLineageReadinessV1(receipt), null);
});

test('rejects v2 receipts with a nonzero projection write or malformed state count', () => {
  const receipt = {
    schema: 'atlas.mapreduce-chunk-readiness-receipt.v2',
    candidateCount: 2,
    chunkCount: 4,
    measured: {
      inputConserved: true,
      chunkStates: { CHUNK_REVISION_QUALIFIED: 4 },
      packetStates: { PACKET_REVISION_QUALIFIED: 4 },
    },
    writes: { postgres: 0, qdrant: 0, valkey: 0, rabbitmq: 0, neo4j: 0, graphify: 0 },
    canonicalAuthority: false,
  };
  receipt.writes.qdrant = 1;
  assert.equal(adaptGanLineageReadinessV1(receipt), null);
  receipt.writes.qdrant = 0;
  receipt.measured.chunkStates.CHUNK_REVISION_QUALIFIED = -1;
  assert.equal(adaptGanLineageReadinessV1(receipt), null);
});

test('retains compatibility with the existing v2 read-only receipt contract', () => {
  const receipt = {
    schema: 'atlas.mapreduce-chunk-readiness-receipt.v2',
    candidateCount: 2,
    chunkCount: 4,
    measured: { inputConserved: true, chunkStates: { CHUNK_REVISION_QUALIFIED: 4 }, packetStates: { PACKET_REVISION_QUALIFIED: 4 } },
    writes: { postgres: 0, qdrant: 0, valkey: 0, rabbitmq: 0, neo4j: 0, graphify: 0 },
    canonicalAuthority: false,
  };
  assert.equal(adaptGanLineageReadinessV1(receipt)?.receiptVersion, 'v2');
});

function eg2V1(overrides = {}) {
  const receipt = {
    schema: 'atlas.eg2-representation-readiness-receipt.v1',
    status: 'EG2_READINESS_VERIFIED',
    canonicalAuthority: false,
    semanticProjectionExercised: false,
    targetTable: 'codebase_chunk_eg2_embeddings',
    representationId: 'semantic_768_eg2_trt_rtx_v1',
    modelRevision: 'embeddinggemma2-300m-q8',
    sourceRevision: 'git:7bb104e58f1',
    inputSha256: 'a'.repeat(64),
    storedPrecision: 'halfvec',
    mrlDimensions: [128, 256, 512, 768],
    projectionRevision: 'eg2-proj-v1',
    ordinalMapChecksum: `sha256:${'b'.repeat(64)}`,
    chunkCount: 136287,
    writes: { postgres: 0, qdrant: 0, valkey: 0, rabbitmq: 0, neo4j: 0, graphify: 0 },
    receiptChecksum: null,
    ...overrides,
  };
  receipt.receiptChecksum = `sha256:${createHash('sha256').update(JSON.stringify(receipt)).digest('hex')}`;
  return receipt;
}

test('accepts a valid EG2 representation readiness receipt and marks semantic projection NOT_EXERCISED', () => {
  const adapted = adaptGanEg2RepresentationReadinessV1(eg2V1());
  assert.equal(adapted?.receiptVersion, 'eg2-v1');
  assert.equal(adapted?.targetTable, 'codebase_chunk_eg2_embeddings');
  assert.equal(adapted?.representationId, 'semantic_768_eg2_trt_rtx_v1');
  assert.equal(adapted?.storedPrecision, 'halfvec');
  assert.deepEqual(adapted?.mrlDimensions, [128, 256, 512, 768]);
  assert.equal(adapted?.semanticProjectionStatus, 'NOT_EXERCISED');
});

test('rejects an EG2 receipt if semanticProjectionExercised is true or targetTable is wrong', () => {
  assert.equal(adaptGanEg2RepresentationReadinessV1(eg2V1({ semanticProjectionExercised: true })), null);
  assert.equal(adaptGanEg2RepresentationReadinessV1(eg2V1({ targetTable: 'codebase_chunk_index' })), null);
  assert.equal(adaptGanEg2RepresentationReadinessV1(eg2V1({ storedPrecision: 'int8' })), null);
});

test('rejects an EG2 receipt with tampered checksum or non-zero writes', () => {
  const tampered = eg2V1();
  tampered.chunkCount = 1;
  assert.equal(adaptGanEg2RepresentationReadinessV1(tampered), null);

  const wrote = eg2V1({ writes: { postgres: 1, qdrant: 0, valkey: 0, rabbitmq: 0, neo4j: 0, graphify: 0 } });
  assert.equal(adaptGanEg2RepresentationReadinessV1(wrote), null);
});
