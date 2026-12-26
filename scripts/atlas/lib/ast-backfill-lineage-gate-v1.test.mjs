import test from 'node:test';
import assert from 'node:assert/strict';
import { assessAstBackfillLineageGateV1 } from './ast-backfill-lineage-gate-v1.mjs';

const readyButUnbound = {
  tablePresent: true,
  hasWorkspaceRevisionColumn: true,
  rowCount: 64642,
  candidateBindingsVerified: false,
};

test('populated lineage schema does not prove candidate bindings', () => {
  const result = assessAstBackfillLineageGateV1(readyButUnbound);
  assert.equal(result.proven, false);
  assert.equal(result.schemaAndRowsPresent, true);
  assert.equal(result.blockedReason, 'CANDIDATE_BINDINGS_UNVERIFIED');
});

test('gate fails when the lineage owner or workspace revision column is missing', () => {
  assert.equal(assessAstBackfillLineageGateV1({ ...readyButUnbound, tablePresent: false, candidateBindingsVerified: true }).proven, false);
  assert.equal(assessAstBackfillLineageGateV1({ ...readyButUnbound, hasWorkspaceRevisionColumn: false, candidateBindingsVerified: true }).proven, false);
});

test('gate fails when the lineage owner has no rows', () => {
  const result = assessAstBackfillLineageGateV1({ ...readyButUnbound, rowCount: 0, candidateBindingsVerified: true });
  assert.equal(result.proven, false);
  assert.equal(result.blockedReason, 'GRAPHIFY_FILES_EMPTY');
});

test('gate passes only with schema readiness and exact candidate binding proof', () => {
  const result = assessAstBackfillLineageGateV1({ ...readyButUnbound, candidateBindingsVerified: true });
  assert.equal(result.proven, true);
  assert.equal(result.blockedReason, null);
});
