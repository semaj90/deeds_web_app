import { createHash } from 'node:crypto';
import { externalDocProjectionPointIdV1, cosineReadbackV1, compareExternalDocReadbackV1 } from './external-doc-projection-readback-v1.mjs';

const hash = value => createHash('sha256').update(value, 'utf8').digest('hex');
const digest = value => typeof value === 'string' ? value.replace(/^sha256:/, '') : null;

// A no-op is justified only by independent payload and vector readback.
export function verifyExternalDocEg1ExistingV1(rows, points, manifest) {
  const byChunk = new Map(rows.map(row => [row.chunk_id, row]));
  if (byChunk.size !== rows.length) throw Error('EG1_DUPLICATE_OR_MISSING_CHUNK');
  const ids = new Set();
  for (const point of points) {
    const id = String(point.id);
    if (ids.has(id)) throw Error('EG1_DUPLICATE_POINT');
    ids.add(id);
    const result = compareExternalDocReadbackV1(byChunk.get(point.payload?.chunk_id), point, manifest);
    if (result.issues.length) throw Error(`EG1_EXISTING_POINT_CONFLICT:${id}:${result.issues.join(',')}`);
  }
  return [...ids];
}

// Descriptors only. Applying them requires a separate authorized writer.
export function proposeExternalDocEg1ProjectionV1(rows, manifest, existingIds = [], canarySize = 8) {
  if (!Number.isSafeInteger(canarySize) || canarySize < 1 || canarySize > 32)
    throw Error('CANARY_SIZE_INVALID');
  if (manifest?.schema !== 'atlas.semantic-doc-embedding-cohort-manifest.v1' ||
      manifest.representation !== 'semantic_768' || !manifest.representationRevision ||
      !manifest.model || !/^[a-f0-9]{64}$/.test(manifest.cohortChecksum ?? ''))
    throw Error('EG1_MANIFEST_INVALID');
  const embedded = rows.filter(row => row.vector_literal != null);
  const cohort = createHash('sha256');
  // Same ordering and serialization as the frozen cohort readback owner.
  for (const row of embedded) cohort.update(`${row.evidence_revision}\n${row.vector_literal}\n`, 'utf8');
  if (embedded.length !== manifest.chunkCount || cohort.digest('hex') !== manifest.cohortChecksum)
    throw Error('EG1_COHORT_DRIFT');
  const chunks = new Set(), points = new Set(), occupied = new Set(existingIds.map(String));
  const descriptors = [], missing = [];
  for (const row of rows) {
    if (!row.chunk_id || chunks.has(row.chunk_id)) throw Error('EG1_DUPLICATE_OR_MISSING_CHUNK');
    chunks.add(row.chunk_id);
    if (row.vector_literal == null) { missing.push(row.chunk_id); continue; }
    if (!row.page_id || !row.evidence_revision || !row.page_evidence || !row.page_checksum ||
        typeof row.text !== 'string' || !row.chunk_checksum || hash(row.text) !== digest(row.chunk_checksum))
      throw Error('EG1_SOURCE_IDENTITY_INVALID');
    let vector;
    try { vector = JSON.parse(row.vector_literal); } catch { throw Error('EG1_VECTOR_INVALID'); }
    if (cosineReadbackV1(row.vector_literal, vector) === null) throw Error('EG1_VECTOR_INVALID');
    const id = externalDocProjectionPointIdV1(row.chunk_id);
    if (points.has(id)) throw Error('EG1_POINT_ID_COLLISION');
    points.add(id);
    if (row.qdrant_point_id != null && String(row.qdrant_point_id) !== String(id))
      throw Error('EG1_STORED_POINT_ID_MISMATCH');
    descriptors.push({ pointId: id, chunkId: row.chunk_id, pageId: row.page_id,
      chunkEvidenceRevision: row.evidence_revision, sourceRevision: row.page_evidence,
      chunkChecksum: row.chunk_checksum, documentChecksum: row.page_checksum,
      vectorLiteralSha256: hash(row.vector_literal), action: occupied.has(String(id)) ? 'VERIFY_EXISTING' : 'PROPOSE_INSERT' });
  }
  descriptors.sort((a, b) => a.chunkId < b.chunkId ? -1 : a.chunkId > b.chunkId ? 1 : 0);
  const inserts = descriptors.filter(d => d.action === 'PROPOSE_INSERT');
  return { schema: 'atlas.external-doc-eg1-projection-proposal.v1', status: 'PROPOSAL_ONLY',
    collection: 'external_programming_docs_768', representation: manifest.representation,
    representationRevision: manifest.representationRevision, model: manifest.model,
    cohortChecksum: manifest.cohortChecksum, embeddedCount: embedded.length, missingCount: missing.length,
    existingCount: descriptors.length - inserts.length, proposedInsertCount: inserts.length,
    canary: inserts.slice(0, canarySize), descriptorChecksum: hash(JSON.stringify(descriptors)),
    missingChecksum: hash(JSON.stringify(missing.sort())), writesPerformed: false, authorized: false };
}
