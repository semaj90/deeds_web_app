import { createHash } from 'node:crypto';

const hash = (text) => createHash('sha256').update(text, 'utf8').digest('hex');
const digest = (value) => typeof value === 'string' ? value.replace(/^sha256:/, '') : null;

/** Legacy numeric IDs used by index-programming-docs-qdrant.mjs for this collection. */
export function externalDocProjectionPointIdV1(chunkId) {
  if (typeof chunkId !== 'string' || !chunkId) throw new Error('CHUNK_ID_REQUIRED');
  return createHash('md5').update(chunkId, 'utf8').digest().readUInt32BE(0) % 2147483648;
}

export function externalDocFrozenCohortChecksumV1(rows) {
  const ordered = [...rows]
    .filter(row => row.vector_literal != null)
    .sort((left, right) => String(left.evidence_revision).localeCompare(String(right.evidence_revision)));
  const checksum = createHash('sha256');
  for (const row of ordered) checksum.update(`${row.evidence_revision}\n${row.vector_literal}\n`, 'utf8');
  return { checksum: checksum.digest('hex'), embeddedRows: ordered.length };
}

// Qdrant cosine collections may normalize vectors on ingestion. Compare direction.
export function cosineReadbackV1(pgLiteral, vector) {
  if (typeof pgLiteral !== 'string' || !pgLiteral.startsWith('[') || !pgLiteral.endsWith(']') ||
      !Array.isArray(vector)) return null;
  const components = pgLiteral.slice(1, -1).split(',');
  // Number('') is zero. Reject malformed pgvector literals before conversion.
  if (components.some(value => !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value.trim()))) return null;
  const source = components.map(Number);
  if (source.length !== 768 || vector.length !== 768 ||
      !source.every(Number.isFinite) || !vector.every(Number.isFinite)) return null;
  let dot = 0, a = 0, b = 0;
  for (let i = 0; i < source.length; i++) {
    dot += source[i] * vector[i];
    a += source[i] ** 2;
    b += vector[i] ** 2;
  }
  if (!a || !b || !Number.isFinite(a) || !Number.isFinite(b) || !Number.isFinite(dot)) return null;
  const cosine = dot / (Math.sqrt(a) * Math.sqrt(b));
  return Number.isFinite(cosine) ? cosine : null;
}

export function compareExternalDocReadbackV1(row, point, expectedRepresentation = null) {
  const p = point?.payload ?? {};
  const issues = [];
  if (!row) return { issues: ['CHUNK_NOT_FOUND'], cosine: null };
  if (String(point?.id) !== String(externalDocProjectionPointIdV1(row.chunk_id))) issues.push('DERIVED_POINT_ID_MISMATCH');
  // The legacy cohort has no row-local model provenance. Require the independently
  // verified cohort manifest when checking the projection's representation claim.
  if (expectedRepresentation) {
    if (p.representation_id !== expectedRepresentation.representation)
      issues.push('REPRESENTATION_ID_MISMATCH');
    if (p.representation_revision !== expectedRepresentation.representationRevision)
      issues.push('REPRESENTATION_REVISION_MISMATCH');
    if (p.embedding_model_revision !== expectedRepresentation.model)
      issues.push('EMBEDDING_MODEL_REVISION_MISMATCH');
  }
  if (p.chunk_id !== row.chunk_id) issues.push('CHUNK_ID_MISMATCH');
  if (p.source_id !== row.page_id) issues.push('PAGE_ID_MISMATCH');
  if (!row.evidence_revision || p.chunk_evidence_revision !== row.evidence_revision)
    issues.push('CHUNK_EVIDENCE_MISMATCH');
  if (!row.page_evidence || p.source_revision !== row.page_evidence)
    issues.push('SOURCE_REVISION_MISMATCH');
  if (!row.chunk_checksum || digest(p.chunk_checksum) !== digest(row.chunk_checksum) ||
      typeof p.text !== 'string' || hash(p.text) !== digest(row.chunk_checksum))
    issues.push('CHUNK_BYTES_MISMATCH');
  if (!row.page_checksum || digest(p.document_checksum) !== digest(row.page_checksum))
    issues.push('DOCUMENT_CHECKSUM_MISMATCH');
  const cosine = cosineReadbackV1(row.vector_literal, point.vector);
  if (cosine === null) issues.push('VECTOR_INVALID');
  // Diagnostic direction tolerance for this readback; model admission is separate.
  else if (cosine < 0.999) issues.push('VECTOR_DIRECTION_MISMATCH');
  if (row.qdrant_point_id && String(row.qdrant_point_id) !== String(point.id))
    issues.push('STORED_POINT_ID_MISMATCH');
  if (p.qdrant_point_id != null && String(p.qdrant_point_id) !== String(point.id))
    issues.push('PAYLOAD_POINT_ID_MISMATCH');
  return { issues, cosine };
}
