import { createHash } from 'node:crypto';
import { canonicalSha256V1 } from '../prefill/canonical-hash-v1.js';
import {
  assertCandidateOrdinalMapIntegrityV1,
  type CandidateOrdinalMapV1,
} from '../features/canonical-candidate-v1.js';
import {
  SemanticRepresentationV2Schema,
  type SemanticRepresentationV2,
} from '../embedding/semantic-representation-v2.js';
import {
  buildSemantic768IdentityManifestV1,
  type Semantic768IdentityManifestV1,
} from './semantic768-identity-manifest-v1.js';

export const SEMANTIC_CANDIDATE_SNAPSHOT_SCHEMA = 'atlas.semantic-candidate-snapshot.v1' as const;

export type SemanticCandidateSnapshotRowV1 = {
  candidateOrdinal: number;
  canonicalId: string;
  packetKey: string;
  sourceRef: string;
  sourceRevision: string;
  chunkRowId: string;
  embeddingDigest: string;
  vector: number[];
};

export type SemanticCandidateSnapshotV1 = {
  schema: typeof SEMANTIC_CANDIDATE_SNAPSHOT_SCHEMA;
  candidateSnapshotRevision: string;
  candidateOrdinalMapChecksum: string;
  workspaceRevision: string;
  representationId: 'semantic_768';
  representationRevision: string;
  dimension: 768;
  rowCount: number;
  rows: SemanticCandidateSnapshotRowV1[];
  identityManifest: Semantic768IdentityManifestV1;
  identityManifestChecksum: string;
  rowIdentityChecksum: string;
  tensorChecksum: string;
  lineageQualified: false;
  canonicalAuthority: false;
  writesPerformed: false;
};

function required(value: string, field: string): string {
  if (!value.trim()) throw new Error(`SEMANTIC_CANDIDATE_SNAPSHOT_${field.toUpperCase()}_REQUIRED`);
  return value.normalize('NFC');
}

function assertVector(vector: readonly number[], ordinal: number): number[] {
  if (vector.length !== 768) throw new Error(`SEMANTIC_CANDIDATE_SNAPSHOT_DIMENSION:${ordinal}`);
  if (vector.some((value) => !Number.isFinite(value))) {
    throw new Error(`SEMANTIC_CANDIDATE_SNAPSHOT_NONFINITE:${ordinal}`);
  }
  return vector.map((value) => (Object.is(value, -0) ? 0 : value));
}

function canonicalRows(rows: readonly SemanticCandidateSnapshotRowV1[]): SemanticCandidateSnapshotRowV1[] {
  if (rows.length === 0) throw new Error('SEMANTIC_CANDIDATE_SNAPSHOT_EMPTY');
  const sorted = [...rows].sort((a, b) => a.candidateOrdinal - b.candidateOrdinal);
  return sorted.map((row, index) => {
    if (row.candidateOrdinal !== index) {
      throw new Error(`SEMANTIC_CANDIDATE_SNAPSHOT_ORDINAL_SEQUENCE:${index}`);
    }
    return {
      candidateOrdinal: row.candidateOrdinal,
      canonicalId: required(row.canonicalId, 'canonical_id'),
      packetKey: required(row.packetKey, 'packet_key'),
      sourceRef: required(row.sourceRef, 'source_ref'),
      sourceRevision: required(row.sourceRevision, 'source_revision'),
      chunkRowId: required(row.chunkRowId, 'chunk_row_id'),
      embeddingDigest: required(row.embeddingDigest, 'embedding_digest'),
      vector: assertVector(row.vector, row.candidateOrdinal),
    };
  });
}

function vectorSha256Float32Le(vector: readonly number[]): string {
  const bytes = Buffer.allocUnsafe(vector.length * 4);
  vector.forEach((value, index) => bytes.writeFloatLE(Math.fround(value), index * 4));
  return createHash('sha256').update(bytes).digest('hex');
}

/**
 * Join independently supplied V2 representation readbacks to the sealed
 * ordinal map before building the matrix consumed by numerical executors.
 * This validates row lineage and vector bytes, but deliberately grants no
 * canonical authority and does not attest how the readback was obtained.
 */
export function buildSemanticCandidateSnapshotFromV2ReadbackV1(input: {
  ordinalMap: CandidateOrdinalMapV1;
  readbacks: readonly {
    candidateOrdinal: number;
    representation: SemanticRepresentationV2 | unknown;
    vector: readonly number[];
  }[];
}): SemanticCandidateSnapshotV1 {
  assertCandidateOrdinalMapIntegrityV1(input.ordinalMap);
  if (input.readbacks.length !== input.ordinalMap.rowCount) {
    throw new Error('SEMANTIC_CANDIDATE_READBACK_ROW_COUNT_MISMATCH');
  }

  const seen = new Set<number>();
  let cohortRepresentationRevision: string | undefined;
  let cohortModelRevision: string | undefined;
  let cohortTokenizerRevision: string | undefined;
  const rows = input.readbacks.map((raw) => {
    if (!Number.isInteger(raw.candidateOrdinal) || raw.candidateOrdinal < 0 || raw.candidateOrdinal >= input.ordinalMap.rowCount) {
      throw new Error('SEMANTIC_CANDIDATE_READBACK_ORDINAL_OUT_OF_RANGE');
    }
    if (seen.has(raw.candidateOrdinal)) throw new Error('SEMANTIC_CANDIDATE_READBACK_DUPLICATE_ORDINAL');
    seen.add(raw.candidateOrdinal);

    const representation = SemanticRepresentationV2Schema.parse(raw.representation);
    if (representation.lineageStatus !== 'REVISION_QUALIFIED'
      || !representation.canonicalChunkId
      || !representation.sourceRevision
      || !representation.workspaceRevision
      || !representation.representationRevision
      || !representation.modelRevision
      || !representation.tokenizerRevision
      || !representation.inputDigest
      || representation.inputDigest.algorithm === 'unqualified'
      || !representation.vectorChecksum) {
      throw new Error(`SEMANTIC_CANDIDATE_READBACK_LINEAGE_INCOMPLETE:${raw.candidateOrdinal}`);
    }
    if (raw.vector.length !== 768 || raw.vector.some((value) => !Number.isFinite(value) || !Number.isFinite(Math.fround(value)))) {
      throw new Error(`SEMANTIC_CANDIDATE_READBACK_VECTOR_INVALID:${raw.candidateOrdinal}`);
    }

    const float32Vector = raw.vector.map((value) => Math.fround(value));
    if (vectorSha256Float32Le(float32Vector) !== representation.vectorChecksum.toLowerCase()) {
      throw new Error(`SEMANTIC_CANDIDATE_READBACK_VECTOR_CHECKSUM_MISMATCH:${raw.candidateOrdinal}`);
    }
    const vector = float32Vector.map((value) => (Object.is(value, -0) ? 0 : value));
    const vectorNorm = Math.hypot(...vector);
    if (!Number.isFinite(vectorNorm) || Math.abs(vectorNorm - 1) > 0.02) {
      throw new Error(`SEMANTIC_CANDIDATE_READBACK_VECTOR_NOT_NORMALIZED:${raw.candidateOrdinal}`);
    }

    const candidate = input.ordinalMap.candidates[raw.candidateOrdinal];
    if (!candidate
      || candidate.canonicalId !== representation.canonicalChunkId
      || candidate.packetKey !== representation.packetKey
      || candidate.sourceRef !== representation.sourceRef
      || candidate.sourceRevision !== representation.sourceRevision
      || candidate.workspaceRevision !== representation.workspaceRevision
      || candidate.semanticRevision !== representation.representationRevision) {
      throw new Error(`SEMANTIC_CANDIDATE_READBACK_IDENTITY_MISMATCH:${raw.candidateOrdinal}`);
    }
    const binding = candidate.representationBindings.find((item) => item.representationId === 'semantic_768');
    if (!binding?.available || binding.dimensions !== 768 || binding.modelRevision !== representation.modelRevision) {
      throw new Error(`SEMANTIC_CANDIDATE_READBACK_MAP_BINDING_MISMATCH:${raw.candidateOrdinal}`);
    }

    if (cohortRepresentationRevision === undefined) {
      cohortRepresentationRevision = representation.representationRevision;
      cohortModelRevision = representation.modelRevision;
      cohortTokenizerRevision = representation.tokenizerRevision;
    } else if (cohortRepresentationRevision !== representation.representationRevision
      || cohortModelRevision !== representation.modelRevision
      || cohortTokenizerRevision !== representation.tokenizerRevision) {
      throw new Error('SEMANTIC_CANDIDATE_READBACK_MIXED_RECIPE');
    }

    return {
      candidateOrdinal: raw.candidateOrdinal,
      canonicalId: representation.canonicalChunkId,
      packetKey: representation.packetKey!,
      sourceRef: representation.sourceRef,
      sourceRevision: representation.sourceRevision,
      chunkRowId: representation.chunkIndexId,
      embeddingDigest: representation.vectorChecksum,
      vector,
    };
  });

  return buildSemanticCandidateSnapshotV1({
    ordinalMap: input.ordinalMap,
    representationRevision: cohortRepresentationRevision!,
    rows,
  });
}

/**
 * Build the one semantic_768 matrix shared by Qdrant and cuVS.
 * CandidateOrdinalMapV1 supplies identity and row order; this function never
 * derives ordinals from database order, vector order, Qdrant IDs, or sorting
 * after the fact. The result is a derived, read-only artifact.
 */
export function buildSemanticCandidateSnapshotV1(input: {
  ordinalMap: CandidateOrdinalMapV1;
  representationRevision: string;
  rows: readonly SemanticCandidateSnapshotRowV1[];
}): SemanticCandidateSnapshotV1 {
  assertCandidateOrdinalMapIntegrityV1(input.ordinalMap);
  const representationRevision = required(input.representationRevision, 'representation_revision');
  if (input.rows.length !== input.ordinalMap.rowCount) {
    throw new Error('SEMANTIC_CANDIDATE_SNAPSHOT_ROW_COUNT_MISMATCH');
  }

  const rows = canonicalRows(input.rows);
  const mapCandidates = input.ordinalMap.candidates;
  const seenChunkRows = new Set<string>();
  const seenPacketKeys = new Set<string>();
  for (const row of rows) {
    const candidate = mapCandidates[row.candidateOrdinal];
    if (!candidate) throw new Error(`SEMANTIC_CANDIDATE_SNAPSHOT_ORDINAL_NOT_IN_MAP:${row.candidateOrdinal}`);
    if (candidate.canonicalId !== row.canonicalId) throw new Error(`SEMANTIC_CANDIDATE_SNAPSHOT_CANONICAL_ID_MISMATCH:${row.candidateOrdinal}`);
    if (candidate.packetKey !== row.packetKey) throw new Error(`SEMANTIC_CANDIDATE_SNAPSHOT_PACKET_KEY_MISMATCH:${row.candidateOrdinal}`);
    if (candidate.sourceRef !== row.sourceRef) throw new Error(`SEMANTIC_CANDIDATE_SNAPSHOT_SOURCE_REF_MISMATCH:${row.candidateOrdinal}`);
    if (candidate.sourceRevision !== row.sourceRevision) throw new Error(`SEMANTIC_CANDIDATE_SNAPSHOT_SOURCE_REVISION_MISMATCH:${row.candidateOrdinal}`);
    if (seenChunkRows.has(row.chunkRowId)) throw new Error(`SEMANTIC_CANDIDATE_SNAPSHOT_CHUNK_DUPLICATE:${row.chunkRowId}`);
    if (seenPacketKeys.has(row.packetKey)) throw new Error(`SEMANTIC_CANDIDATE_SNAPSHOT_PACKET_DUPLICATE:${row.packetKey}`);
    seenChunkRows.add(row.chunkRowId);
    seenPacketKeys.add(row.packetKey);
  }

  const identityManifest = buildSemantic768IdentityManifestV1({
    representationRevision,
    rows: rows.map(({ packetKey, sourceRevision, vector }) => ({ packetKey, sourceRevision, vector })),
  });
  const rowIdentityChecksum = canonicalSha256V1({
    schema: SEMANTIC_CANDIDATE_SNAPSHOT_SCHEMA,
    workspaceRevision: input.ordinalMap.workspaceRevision,
    candidateOrdinalMapChecksum: input.ordinalMap.ordinalMapChecksum,
    representationRevision,
    rows: rows.map(({ vector: _vector, ...identity }) => identity),
  });
  const tensorChecksum = canonicalSha256V1({
    schema: 'atlas.semantic-candidate-tensor.v1',
    representationId: 'semantic_768',
    representationRevision,
    dimension: 768,
    rows: rows.map(({ candidateOrdinal, vector }) => ({ candidateOrdinal, vector })),
  });
  const candidateSnapshotRevision = `sha256:${canonicalSha256V1({
    schema: SEMANTIC_CANDIDATE_SNAPSHOT_SCHEMA,
    workspaceRevision: input.ordinalMap.workspaceRevision,
    candidateOrdinalMapChecksum: input.ordinalMap.ordinalMapChecksum,
    representationRevision,
    identityManifestChecksum: identityManifest.identityManifestChecksum,
    rowIdentityChecksum,
    tensorChecksum,
  })}`;

  return {
    schema: SEMANTIC_CANDIDATE_SNAPSHOT_SCHEMA,
    candidateSnapshotRevision,
    candidateOrdinalMapChecksum: input.ordinalMap.ordinalMapChecksum,
    workspaceRevision: input.ordinalMap.workspaceRevision,
    representationId: 'semantic_768',
    representationRevision,
    dimension: 768,
    rowCount: rows.length,
    rows,
    identityManifest,
    identityManifestChecksum: identityManifest.identityManifestChecksum,
    rowIdentityChecksum,
    tensorChecksum,
    lineageQualified: false,
    canonicalAuthority: false,
    writesPerformed: false,
  };
}

export function assertSemanticCandidateSnapshotV1(
  snapshot: SemanticCandidateSnapshotV1,
  ordinalMap: CandidateOrdinalMapV1,
): void {
  if (snapshot.schema !== SEMANTIC_CANDIDATE_SNAPSHOT_SCHEMA) throw new Error('SEMANTIC_CANDIDATE_SNAPSHOT_SCHEMA_MISMATCH');
  if (snapshot.canonicalAuthority || snapshot.writesPerformed || snapshot.lineageQualified) {
    throw new Error('SEMANTIC_CANDIDATE_SNAPSHOT_PROMOTION_NOT_ALLOWED');
  }
  const rebuilt = buildSemanticCandidateSnapshotV1({
    ordinalMap,
    representationRevision: snapshot.representationRevision,
    rows: snapshot.rows,
  });
  if (rebuilt.candidateSnapshotRevision !== snapshot.candidateSnapshotRevision
    || rebuilt.rowIdentityChecksum !== snapshot.rowIdentityChecksum
    || rebuilt.tensorChecksum !== snapshot.tensorChecksum) {
    throw new Error('SEMANTIC_CANDIDATE_SNAPSHOT_CHECKSUM_MISMATCH');
  }
}
