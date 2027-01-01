import test from 'node:test';
import assert from 'node:assert/strict';
import { buildOpenSpecEvidenceMaskV1, OPENSPEC_EVIDENCE_MASK_BITS_V1 } from './openspec-evidence-mask-v1.mjs';

test('encodes catalog presence without claiming acceptance when counts drift', () => {
  const result = buildOpenSpecEvidenceMaskV1({
    catalogReferenceCount: 2,
    catalogReferencePresent: true,
    tableReferenceCount: 2,
    rowCountsMatch: false,
  });
  assert.equal(result.mask, OPENSPEC_EVIDENCE_MASK_BITS_V1.PG_CATALOG_PRESENT);
  assert.equal(result.taskCompletionAuthority, false);
});

test('sets only the explicitly supplied current lineage and receipt bits', () => {
  const result = buildOpenSpecEvidenceMaskV1({
    catalogReferenceCount: 1,
    catalogReferencePresent: true,
    tableReferenceCount: 1,
    rowCountsMatch: true,
    currentSourceRefIndexed: false,
    currentTaskHashIndexed: true,
    validationReceiptBound: true,
    taskEvidenceRelationBound: false,
    evidenceChunkBound: false,
  });
  const expected = OPENSPEC_EVIDENCE_MASK_BITS_V1.PG_CATALOG_PRESENT
    | OPENSPEC_EVIDENCE_MASK_BITS_V1.PG18_ROW_COUNTS_MATCH
    | OPENSPEC_EVIDENCE_MASK_BITS_V1.CURRENT_TASK_HASH_INDEXED
    | OPENSPEC_EVIDENCE_MASK_BITS_V1.VALIDATION_RECEIPT_BOUND;
  assert.equal(result.mask, expected);
  assert.equal(result.bits.CURRENT_SOURCE_REF_INDEXED, false);
  assert.equal(result.bits.TASK_EVIDENCE_RELATION_BOUND, false);
  assert.equal(result.bits.CANONICAL_TASK_ROW_BOUND, false);
});
