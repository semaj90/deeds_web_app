/** Check deployed response semantics independently of HTTP success. */
export function assessQualifiedBm25ResponseV1({ httpStatus, data, scope, queryChecksum }) {
  const blockers = [];
  const rows = Array.isArray(data?.results) ? data.results : [];
  if (httpStatus < 200 || httpStatus >= 300) blockers.push('HTTP_REFUSED');
  if (data?.qualified_only !== true) blockers.push('QUALIFIED_SCOPE_NOT_ENFORCED');
  if (data?.qualified_workspace_revision !== scope.workspace_revision) blockers.push('WORKSPACE_ECHO_MISMATCH');
  if (data?.lane !== 'postgres_bm25' || data?.score_type !== 'PARADEDB_BM25') blockers.push('SCORER_NOT_CONFIRMED');
  if (!queryChecksum || data?.query_checksum !== queryChecksum) blockers.push('QUERY_IDENTITY_MISMATCH');
  if (data?.scorer_revision !== 'pg-search-bm25-v1' || data?.read_only !== true) blockers.push('SCORER_RECEIPT_INVALID');
  if (!rows.length) blockers.push('NO_RESULTS');
  const digest = /^sha256:[a-f0-9]{64}$/;
  const qualified = rows.filter(r => r && r.source_ref === scope.source_ref && r.source_revision === scope.source_revision &&
    r.workspace_revision === scope.workspace_revision && r.identity_status === 'PASS' && r.score_type === 'PARADEDB_BM25' &&
    typeof r.canonical_chunk_id === 'string' && r.canonical_chunk_id.length > 0 && typeof r.packet_key === 'string' && r.packet_key.length > 0 &&
    digest.test(r.content_hash ?? '') && r.content_hash_recipe === 'fullrepo-source-ordinal-content-sha256-v1' &&
    Number.isFinite(r.score));
  if (new Set(rows.map(r => r?.canonical_chunk_id)).size !== rows.length) blockers.push('DUPLICATE_CHUNK_ID');
  if (qualified.length !== rows.length) blockers.push('RESULT_IDENTITY_MISMATCH');
  return { returned: rows.length, qualified: qualified.length, deployedQualifiedProof: blockers.length === 0, blockers };
}
