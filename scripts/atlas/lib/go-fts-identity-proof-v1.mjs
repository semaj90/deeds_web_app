const fields = ['id', 'source_ref', 'content_hash', 'workspace_revision', 'source_revision',
  'representation_revision', 'lineage_binding_checksum', 'lineage_producer_revision', 'packet_key', 'canonical_chunk_id',
  'proven_lineage_count', 'bound_lineage_count', 'identity_status', 'identity_reason'];
const digest = value => typeof value === 'string' && /^(?:sha256:)?[a-f0-9]{64}$/i.test(value);

export function assessGoFtsIdentityProofV1(response, httpStatus) {
  const rows = Array.isArray(response?.results) ? response.results : [];
  const coverage = Object.fromEntries(fields.map(field => [field, rows.filter(row => row && Object.hasOwn(row, field)).length]));
  const valid = row => row && fields.every(field => Object.hasOwn(row, field))
    && typeof row.id === 'string' && row.id.length > 0 && typeof row.source_ref === 'string' && row.source_ref.length > 0
    && digest(row.content_hash) && digest(row.workspace_revision) && digest(row.source_revision)
    && !!row.representation_revision && digest(row.lineage_binding_checksum)
    && typeof row.packet_key === 'string' && row.packet_key.length > 0
    && typeof row.canonical_chunk_id === 'string' && row.canonical_chunk_id.length > 0
    && row.proven_lineage_count === 1 && row.bound_lineage_count === 1
    && typeof row.lineage_producer_revision === 'string' && row.lineage_producer_revision.length > 0
    && row.identity_status === 'PASS';
  const passed = rows.filter(valid).length;
  return { status: httpStatus === 200 && rows.length > 0 && passed === rows.length
    && response?.identity_status === 'PASS' && response?.read_only === true ? 'PROVEN' : 'REVIEW_REQUIRED',
    resultCount: rows.length, passed, coverage };
}
