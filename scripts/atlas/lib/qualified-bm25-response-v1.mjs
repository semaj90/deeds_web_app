/** Check deployed response semantics independently of HTTP success. */
export function assessQualifiedBm25ResponseV1({ httpStatus, data, scope }) {
  const blockers = [];
  const rows = Array.isArray(data?.results) ? data.results : [];
  if (httpStatus < 200 || httpStatus >= 300) blockers.push('HTTP_REFUSED');
  if (data?.qualified_only !== true) blockers.push('QUALIFIED_SCOPE_NOT_ENFORCED');
  if (data?.qualified_workspace_revision !== scope.workspace_revision) blockers.push('WORKSPACE_ECHO_MISMATCH');
  if (data?.lane !== 'postgres_bm25' || data?.score_type !== 'PARADEDB_BM25') blockers.push('SCORER_NOT_CONFIRMED');
  if (!rows.length) blockers.push('NO_RESULTS');
  const qualified = rows.filter(r => r.source_ref === scope.source_ref && r.source_revision === scope.source_revision &&
    r.workspace_revision === scope.workspace_revision && r.identity_status === 'PASS' && r.score_type === 'PARADEDB_BM25' &&
    typeof r.canonical_chunk_id === 'string' && r.canonical_chunk_id.length > 0 && Number.isFinite(r.score));
  if (qualified.length !== rows.length) blockers.push('RESULT_IDENTITY_MISMATCH');
  return { returned: rows.length, qualified: qualified.length, deployedQualifiedProof: blockers.length === 0, blockers };
}
