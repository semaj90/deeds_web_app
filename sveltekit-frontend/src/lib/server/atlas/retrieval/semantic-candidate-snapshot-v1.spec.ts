import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import {
  buildSemanticCandidateSnapshotFromV2ReadbackV1,
  buildSemanticCandidateSnapshotV1,
} from './semantic-candidate-snapshot-v1.js';
import { materializeCandidateOrdinalMap } from '../features/canonical-candidate-v1.js';
import { buildSemanticRepresentationV2 } from '../embedding/semantic-representation-v2.js';

const workspaceRevision = 'sha256:workspace-v1';
const representationRevision = 'semantic_768:v1';
const modelRevision = `sha256:${'f'.repeat(64)}`;
const vector = (value: number) => Array.from({ length: 768 }, () => value);

function map() {
  return materializeCandidateOrdinalMap({
    candidateSnapshotRevision: 'snapshot:fixture-v1',
    workspaceRevision,
    producerRevision: 'producer:fixture-v1',
    candidates: [
      { canonicalId: 'chunk:b', packetKey: 'packet:b', sourceRef: 'src/b.ts', treeNodeId: null, symbolVersionId: null, workspaceRevision, sourceRevision: 'sha256:source-b', graphRevision: null, semanticRevision: representationRevision, degradedIdentity: false, evidenceRefs: [], representationBindings: [{ representationId: 'semantic_768', family: 'EMBEDDINGGEMMA_MRL', dimensions: 768, modelRevision, projectionKind: 'NONE', sourceRepresentationId: null, projectionRevision: null, normalized: true, available: true, availabilityReason: null }] },
      { canonicalId: 'chunk:a', packetKey: 'packet:a', sourceRef: 'src/a.ts', treeNodeId: null, symbolVersionId: null, workspaceRevision, sourceRevision: 'sha256:source-a', graphRevision: null, semanticRevision: representationRevision, degradedIdentity: false, evidenceRefs: [], representationBindings: [{ representationId: 'semantic_768', family: 'EMBEDDINGGEMMA_MRL', dimensions: 768, modelRevision, projectionKind: 'NONE', sourceRepresentationId: null, projectionRevision: null, normalized: true, available: true, availabilityReason: null }] },
    ],
  });
}

function rows() {
  return [
    { candidateOrdinal: 1, canonicalId: 'chunk:b', packetKey: 'packet:b', sourceRef: 'src/b.ts', sourceRevision: 'sha256:source-b', chunkRowId: 'chunk-row-b', embeddingDigest: 'sha256:embedding-b', vector: vector(2) },
    { candidateOrdinal: 0, canonicalId: 'chunk:a', packetKey: 'packet:a', sourceRef: 'src/a.ts', sourceRevision: 'sha256:source-a', chunkRowId: 'chunk-row-a', embeddingDigest: 'sha256:embedding-a', vector: vector(1) },
  ];
}

function unitVector(index: number): number[] {
  const result = Array(768).fill(0);
  result[index] = 1;
  return result;
}

function vectorChecksum(values: readonly number[]): string {
  const bytes = Buffer.allocUnsafe(values.length * 4);
  values.forEach((value, index) => bytes.writeFloatLE(Math.fround(value), index * 4));
  return createHash('sha256').update(bytes).digest('hex');
}

function v2Readback(candidateOrdinal: number) {
  const item = candidateOrdinal === 0
    ? { canonicalId: 'chunk:a', packetKey: 'packet:a', sourceRef: 'src/a.ts', sourceRevision: 'sha256:source-a', chunkIndexId: '11111111-1111-4111-8111-111111111111' }
    : { canonicalId: 'chunk:b', packetKey: 'packet:b', sourceRef: 'src/b.ts', sourceRevision: 'sha256:source-b', chunkIndexId: '22222222-2222-4222-8222-222222222222' };
  const values = unitVector(candidateOrdinal);
  return {
    candidateOrdinal,
    vector: values,
    representation: buildSemanticRepresentationV2({
      chunkIndexId: item.chunkIndexId,
      canonicalChunkId: item.canonicalId,
      packetKey: item.packetKey,
      sourceRef: item.sourceRef,
      sourceRevision: item.sourceRevision,
      workspaceRevision,
      representationRevision,
      modelRevision,
      tokenizerRevision: `sha256:${'e'.repeat(64)}`,
      inputDigest: { algorithm: 'sha256', value: 'a'.repeat(64), producerRevision: 'fixture-input-hash:r1' },
      vectorChecksum: vectorChecksum(values),
      lineageStatus: 'REVISION_QUALIFIED',
      canonicalAuthority: false,
    }),
  };
}

describe('SemanticCandidateSnapshotV1', () => {
  it('uses the ordinal map as the shared matrix order', () => {
    const snapshot = buildSemanticCandidateSnapshotV1({ ordinalMap: map(), representationRevision, rows: rows() });
    expect(snapshot.rows.map((row) => row.candidateOrdinal)).toEqual([0, 1]);
    expect(snapshot.rows.map((row) => row.packetKey)).toEqual(['packet:a', 'packet:b']);
    expect(snapshot.dimension).toBe(768);
    expect(snapshot.canonicalAuthority).toBe(false);
    expect(snapshot.writesPerformed).toBe(false);
    expect(snapshot.lineageQualified).toBe(false);
  });

  it('replays with stable identity and tensor checksums', () => {
    const first = buildSemanticCandidateSnapshotV1({ ordinalMap: map(), representationRevision, rows: rows() });
    const second = buildSemanticCandidateSnapshotV1({ ordinalMap: map(), representationRevision, rows: rows().reverse() });
    expect(second.candidateSnapshotRevision).toBe(first.candidateSnapshotRevision);
    expect(second.rowIdentityChecksum).toBe(first.rowIdentityChecksum);
    expect(second.tensorChecksum).toBe(first.tensorChecksum);
  });

  it('fails closed when a row does not match the ordinal map', () => {
    expect(() => buildSemanticCandidateSnapshotV1({
      ordinalMap: map(),
      representationRevision,
      rows: rows().map((row) => row.candidateOrdinal === 0 ? { ...row, sourceRevision: 'sha256:wrong' } : row),
    })).toThrow('SEMANTIC_CANDIDATE_SNAPSHOT_SOURCE_REVISION_MISMATCH');
  });

  it('fails closed for non-finite or incorrectly sized vectors', () => {
    expect(() => buildSemanticCandidateSnapshotV1({
      ordinalMap: map(),
      representationRevision,
      rows: rows().map((row) => row.candidateOrdinal === 0 ? { ...row, vector: [Number.NaN] } : row),
    })).toThrow('SEMANTIC_CANDIDATE_SNAPSHOT_DIMENSION');
  });

  it('requires a nonblank cohort representation revision', () => {
    expect(() => buildSemanticCandidateSnapshotV1({
      ordinalMap: map(),
      representationRevision: '  ',
      rows: rows(),
    })).toThrow('SEMANTIC_CANDIDATE_SNAPSHOT_REPRESENTATION_REVISION_REQUIRED');
  });

  it('requires complete ordinal coverage rather than treating absent rows as zero-valued features', () => {
    expect(() => buildSemanticCandidateSnapshotV1({
      ordinalMap: map(),
      representationRevision,
      rows: rows().slice(1),
    })).toThrow('SEMANTIC_CANDIDATE_SNAPSHOT_ROW_COUNT_MISMATCH');
  });

  it('builds a snapshot only from complete V2 readbacks matching the exact ordinal map', () => {
    const snapshot = buildSemanticCandidateSnapshotFromV2ReadbackV1({
      ordinalMap: map(),
      readbacks: [v2Readback(1), v2Readback(0)],
    });
    expect(snapshot.rows.map((row) => row.candidateOrdinal)).toEqual([0, 1]);
    expect(snapshot.rows.map((row) => row.embeddingDigest)).toEqual([
      vectorChecksum(unitVector(0)), vectorChecksum(unitVector(1)),
    ]);
    expect(snapshot).toMatchObject({ lineageQualified: false, canonicalAuthority: false, writesPerformed: false });
  });

  it('rejects missing model lineage, mismatched identity, or vector bytes before producing a snapshot', () => {
    const missingTokenizer = v2Readback(0);
    const incompleteRepresentation = { ...missingTokenizer.representation } as Record<string, unknown>;
    delete incompleteRepresentation.tokenizerRevision;
    expect(() => buildSemanticCandidateSnapshotFromV2ReadbackV1({
      ordinalMap: map(),
      readbacks: [{ ...missingTokenizer, representation: incompleteRepresentation }, v2Readback(1)],
    })).toThrow();

    const mismatched = v2Readback(0);
    expect(() => buildSemanticCandidateSnapshotFromV2ReadbackV1({
      ordinalMap: map(),
      readbacks: [{ ...mismatched, representation: { ...mismatched.representation, sourceRef: 'src/other.ts' } }, v2Readback(1)],
    })).toThrow('SEMANTIC_CANDIDATE_READBACK_IDENTITY_MISMATCH:0');

    const altered = v2Readback(0);
    altered.vector[0] = 0.5;
    expect(() => buildSemanticCandidateSnapshotFromV2ReadbackV1({
      ordinalMap: map(),
      readbacks: [altered, v2Readback(1)],
    })).toThrow('SEMANTIC_CANDIDATE_READBACK_VECTOR_CHECKSUM_MISMATCH:0');
  });
});
