import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyInventoryEvidenceV1,
  reviewEg2InventoryAlignmentV1,
  buildEg2InventoryAlignmentQueryV1,
} from './eg2-inventory-alignment-v1.mjs';

test('only an exact revision match counts as evidence', () => {
  assert.equal(classifyInventoryEvidenceV1({ hasRevision: false, exactMatch: true, refOrPathMatch: true }), 'NO_SOURCE_REVISION');
  assert.equal(classifyInventoryEvidenceV1({ hasRevision: true, exactMatch: true, refOrPathMatch: true }), 'SOURCE_REF_AND_REVISION_MATCHED_SCREENING');
  assert.equal(classifyInventoryEvidenceV1({ hasRevision: true, exactMatch: false, refOrPathMatch: true }), 'REF_ONLY_REVISION_UNMATCHED');
  assert.equal(classifyInventoryEvidenceV1({ hasRevision: true, exactMatch: false, refOrPathMatch: false }), 'NONE');
});

test('query is read-only SQL', () => {
  assert.doesNotMatch(buildEg2InventoryAlignmentQueryV1(), /\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE)\b/i);
});

test('review reports inventory-only counts and never approves writes', async () => {
  const port = { query: async () => ({ rows: [{ inventory: 10, has_revision: 8, symbol_exact: 3, symbol_ref_any: 5, ast_exact: 1, ast_path_any: 4, ast_unattributed_exact: 2, ast_unattributed_path_any: 5 }] }) };
  const out = await reviewEg2InventoryAlignmentV1(port);
  assert.equal(out.status, 'INVENTORY_ONLY');
  assert.equal(out.writeApproved, false);
  assert.equal(out.writesPerformed, false);
  assert.deepEqual(out.symbol, { sourceRefAndRevisionMatchedScreening: 3, refOnlyRevisionUnmatched: 2 });
  assert.deepEqual(out.ast, { repositoryPathAndRevisionMatchedScreening: 1, pathOnlyRevisionUnmatched: 3, unattributedNilRepoId: { pathAndRevisionMatchedScreening: 2, pathOnlyRevisionUnmatched: 3 } });
});

test('missing row fails closed', async () => {
  await assert.rejects(reviewEg2InventoryAlignmentV1({ query: async () => ({ rows: [] }) }), /NO_ROW/);
});
