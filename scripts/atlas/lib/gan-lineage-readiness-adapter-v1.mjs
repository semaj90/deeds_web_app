import { createHash } from 'node:crypto';

function stateCountTotal(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const counts = Object.values(value);
  if (counts.length === 0 || counts.some((count) => !Number.isInteger(count) || count < 0)) return null;
  return counts.reduce((sum, count) => sum + count, 0);
}

/** Normalize explicitly named MapReduce readiness receipts for the read-only GAN audit. */
export function adaptGanLineageReadinessV1(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;

  if (body.schema === 'atlas.mapreduce-chunk-readiness-receipt.v2') {
    const writeLanes = ['postgres', 'qdrant', 'valkey', 'rabbitmq', 'neo4j', 'graphify'];
    const chunkStates = body.measured?.chunkStates;
    const packetStates = body.measured?.packetStates;
    const chunkStateRows = stateCountTotal(chunkStates);
    const packetStateRows = stateCountTotal(packetStates);
    const writesAreZero = writeLanes.every((lane) => body.writes?.[lane] === 0);
    if (body.measured?.inputConserved !== true
        || body.canonicalAuthority !== false
        || !Number.isInteger(body.candidateCount) || body.candidateCount < 1
        || !Number.isInteger(body.chunkCount) || body.chunkCount < 1
        || !writesAreZero
        || chunkStateRows !== body.chunkCount
        || packetStateRows !== body.chunkCount) return null;
    return {
      receiptVersion: 'v2',
      candidateCount: body.candidateCount,
      chunkCount: body.chunkCount,
      chunkStates,
      packetStates: body.measured.packetStates ?? {},
      semantic768: body.measured.semantic768States ?? null,
      semantic768Quality: null,
      semanticRepresentationBinding: null,
      summary: body.measured.summaryStates ?? null,
      summarySemantic: body.measured.summarySemanticStates ?? null,
    };
  }

  if (body.schema !== 'atlas.mapreduce-chunk-readiness-receipt.v3'
      || body.status !== 'READINESS_REPLAY_COMPLETE'
      || body.currentSemanticOwner?.table !== 'codebase_chunk_index'
      || body.currentSemanticOwner?.column !== 'content_embedding_768'
      || body.currentSemanticOwner?.storageType !== 'vector(768)'
      || body.canonicalAuthority !== false
      || !Number.isInteger(body.candidateCount) || body.candidateCount < 1
      || !Number.isInteger(body.chunkCount) || body.chunkCount < 1
      || !body.measured || !body.writes || typeof body.writes !== 'object') return null;

  const checksumBody = { ...body, receiptChecksum: null };
  const expectedChecksum = `sha256:${createHash('sha256').update(JSON.stringify(checksumBody)).digest('hex')}`;
  const receiptChecksumValid = typeof body.receiptChecksum === 'string' && body.receiptChecksum === expectedChecksum;
  const expectedWriteCounters = ['postgres', 'qdrant', 'valkey', 'rabbitmq', 'neo4j', 'graphify'];
  const writesAreZero = expectedWriteCounters.every((key) => body.writes[key] === 0);
  const measured = body.measured;
  const packetQualified = Number(measured.packetStates?.PACKET_REVISION_QUALIFIED ?? 0);
  const chunkQualified = Number(measured.chunkStates?.CHUNK_REVISION_QUALIFIED ?? 0);
  const bytesMatched = Number(measured.currentSourceBytesMatchRows ?? -1);
  const exactDigests = Number(measured.exactSourceFileDigestRows ?? -1);
  const filesRehashed = Number(measured.currentSourceFilesRehashed ?? 0);

  if (!receiptChecksumValid || !writesAreZero
      || packetQualified !== body.chunkCount
      || chunkQualified !== body.chunkCount
      || bytesMatched !== body.chunkCount
      || exactDigests !== body.chunkCount
      || filesRehashed < 1) return null;

  return {
    receiptVersion: 'v3',
    candidateCount: body.candidateCount,
    chunkCount: body.chunkCount,
    chunkStates: measured.chunkStates,
    packetStates: measured.packetStates,
    semantic768: measured.semantic768PhysicalStates ?? null,
    semantic768Quality: measured.semantic768QualityStates ?? null,
    semanticRepresentationBinding: measured.semanticRepresentationBindingStates ?? null,
    summary: measured.summaryStates ?? null,
    summarySemantic: measured.summarySemanticStates ?? null,
  };
}

const SHA256_RE = /^(?:sha256:)?[a-f0-9]{64}$/i;
const PREFIXED_SHA256_RE = /^sha256:[a-f0-9]{64}$/i;

function isNonEmptyString(v) {
  return typeof v === 'string' && v.trim().length > 0;
}

/**
 * Validate a versioned EG2 representation-aware readiness receipt for
 * `codebase_chunk_eg2_embeddings` without altering the V3 `codebase_chunk_index` contract.
 * Keeps semantic projection status `NOT_EXERCISED` unless independently measured.
 */
export function adaptGanEg2RepresentationReadinessV1(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  if (body.schema !== 'atlas.eg2-representation-readiness-receipt.v1'
      || body.status !== 'EG2_READINESS_VERIFIED'
      || body.canonicalAuthority !== false
      || body.semanticProjectionExercised !== false
      || body.targetTable !== 'codebase_chunk_eg2_embeddings'
      || !isNonEmptyString(body.representationId)
      || !isNonEmptyString(body.modelRevision)
      || !isNonEmptyString(body.sourceRevision)
      || !isNonEmptyString(body.inputSha256) || !SHA256_RE.test(body.inputSha256)
      || (body.storedPrecision !== 'halfvec' && body.storedPrecision !== 'fp32')
      || !Array.isArray(body.mrlDimensions) || body.mrlDimensions.length < 1
      || !body.mrlDimensions.every((d) => Number.isInteger(d) && d > 0)
      || !isNonEmptyString(body.projectionRevision)
      || !isNonEmptyString(body.ordinalMapChecksum) || !PREFIXED_SHA256_RE.test(body.ordinalMapChecksum)
      || !Number.isInteger(body.chunkCount) || body.chunkCount < 1
      || !body.writes || typeof body.writes !== 'object') {
    return null;
  }

  const expectedWriteCounters = ['postgres', 'qdrant', 'valkey', 'rabbitmq', 'neo4j', 'graphify'];
  if (!expectedWriteCounters.every((key) => body.writes[key] === 0)) return null;

  const checksumBody = { ...body, receiptChecksum: null };
  const expectedChecksum = `sha256:${createHash('sha256').update(JSON.stringify(checksumBody)).digest('hex')}`;
  if (typeof body.receiptChecksum !== 'string' || body.receiptChecksum !== expectedChecksum) {
    return null;
  }

  return {
    receiptVersion: 'eg2-v1',
    targetTable: body.targetTable,
    representationId: body.representationId,
    modelRevision: body.modelRevision,
    sourceRevision: body.sourceRevision,
    inputSha256: body.inputSha256,
    storedPrecision: body.storedPrecision,
    mrlDimensions: [...body.mrlDimensions],
    projectionRevision: body.projectionRevision,
    ordinalMapChecksum: body.ordinalMapChecksum,
    chunkCount: body.chunkCount,
    semanticProjectionStatus: 'NOT_EXERCISED',
  };
}
