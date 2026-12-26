/**
 * AST_BF_03 gate: schema readiness is necessary, but candidate-specific lineage proof is required.
 */
export function assessAstBackfillLineageGateV1({
  tablePresent,
  hasWorkspaceRevisionColumn,
  rowCount,
  candidateBindingsVerified,
}) {
  const schemaAndRowsPresent = Boolean(tablePresent && hasWorkspaceRevisionColumn && Number(rowCount) > 0);
  const proven = schemaAndRowsPresent && candidateBindingsVerified === true;
  return {
    proven,
    schemaAndRowsPresent,
    candidateBindingsVerified: candidateBindingsVerified === true,
    blockedReason: proven
      ? null
      : !tablePresent
        ? 'GRAPHIFY_FILES_TABLE_MISSING'
        : !hasWorkspaceRevisionColumn
          ? 'GRAPHIFY_FILES_WORKSPACE_REVISION_COLUMN_MISSING'
          : Number(rowCount) <= 0
            ? 'GRAPHIFY_FILES_EMPTY'
            : 'CANDIDATE_BINDINGS_UNVERIFIED',
  };
}
