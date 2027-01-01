export const OPENSPEC_EVIDENCE_MASK_BITS_V1 = Object.freeze({
  PG_CATALOG_PRESENT: 1 << 0,
  PG18_ROW_COUNTS_MATCH: 1 << 1,
  CURRENT_SOURCE_REF_INDEXED: 1 << 2,
  CURRENT_TASK_HASH_INDEXED: 1 << 3,
  VALIDATION_RECEIPT_BOUND: 1 << 4,
  TASK_EVIDENCE_RELATION_BOUND: 1 << 5,
  EVIDENCE_CHUNK_BOUND: 1 << 6,
  CANONICAL_TASK_ROW_BOUND: 1 << 7,
});

export function buildOpenSpecEvidenceMaskV1(input) {
  const checks = {
    PG_CATALOG_PRESENT: input.catalogReferenceCount > 0 && input.catalogReferencePresent === true,
    PG18_ROW_COUNTS_MATCH: input.tableReferenceCount > 0 && input.rowCountsMatch === true,
    CURRENT_SOURCE_REF_INDEXED: input.currentSourceRefIndexed === true,
    CURRENT_TASK_HASH_INDEXED: input.currentTaskHashIndexed === true,
    VALIDATION_RECEIPT_BOUND: input.validationReceiptBound === true,
    TASK_EVIDENCE_RELATION_BOUND: input.taskEvidenceRelationBound === true,
    EVIDENCE_CHUNK_BOUND: input.evidenceChunkBound === true,
    CANONICAL_TASK_ROW_BOUND: input.canonicalTaskRowBound === true,
  };
  const mask = Object.entries(checks).reduce((value, [key, enabled]) =>
    enabled ? value | OPENSPEC_EVIDENCE_MASK_BITS_V1[key] : value, 0);
  return Object.freeze({
    schema: 'atlas.openspec-evidence-mask.v1',
    mask,
    bits: Object.freeze(checks),
    taskCompletionAuthority: false,
  });
}
