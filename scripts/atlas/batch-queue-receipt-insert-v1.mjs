// Pure builder for atlas_batch_queue_receipts inserts. Performs NO database I/O.
// Validates a preview receipt against table constraints and returns a parameterized,
// idempotent INSERT. This module performs NO database I/O; no receipt insert is run here.
const SHA = /^sha256:[0-9a-f]{64}$/;
const OPTIONAL_CHECKSUMS = [
  'sourceRevisionSetChecksum', 'ordinalMapChecksum', 'featureSnapshotChecksum', 'contextManifestChecksum',
  'topkReceiptChecksum', 'validationReceiptChecksum',
];
const OPTIONAL_REVISIONS = [
  'workspaceRevision', 'candidateSnapshotRevision', 'representationId', 'representationRevision',
  'embeddingModelRevision', 'graphRevision', 'ontologyRevision', 'featureSchemaRevision',
];

export function buildReceiptInsert(receipt) {
  const errors = [];
  if (receipt?.schema !== 'atlas.batch-queue-receipt.v1') errors.push('SCHEMA_MISMATCH');
  if (!SHA.test(receipt?.workboardSha256 ?? '')) errors.push('WORKBOARD_SHA_INVALID');
  if (!SHA.test(receipt?.receiptSha256 ?? '')) errors.push('RECEIPT_SHA_INVALID');
  if (!Number.isInteger(receipt?.poolSize) || receipt.poolSize < 1 || receipt.poolSize > 3) errors.push('POOL_SIZE_INVALID');
  if (receipt?.writesPerformed !== 0) errors.push('WRITES_PERFORMED_NONZERO');
  if (!Array.isArray(receipt?.outcomes)) errors.push('OUTCOMES_NOT_ARRAY');
  if (Number.isNaN(Date.parse(receipt?.generatedAt ?? ''))) errors.push('GENERATED_AT_INVALID');
  for (const field of ['queued', 'previewBuilt', 'blocked']) {
    if (!Number.isInteger(receipt?.[field]) || receipt[field] < 0) errors.push(`${field.toUpperCase()}_INVALID`);
  }
  for (const field of OPTIONAL_CHECKSUMS) {
    if (receipt?.[field] != null && !SHA.test(receipt[field])) errors.push(`${field.toUpperCase()}_INVALID`);
  }
  for (const field of OPTIONAL_REVISIONS) {
    if (receipt?.[field] != null && (typeof receipt[field] !== 'string' || receipt[field].trim().length === 0)) {
      errors.push(`${field.toUpperCase()}_INVALID`);
    }
  }
  if (receipt?.trainingEligible === true) errors.push('TRAINING_ELIGIBILITY_NOT_AUTHORIZED');
  if (errors.length) return { ok: false, errors };

  const sql = `INSERT INTO atlas_batch_queue_receipts
    (schema_version, generated_at, workboard_sha256, receipt_sha256, pool_size, queued,
     preview_built, blocked, writes_performed, canonical, outcomes, workspace_revision,
     source_revision_set_checksum, candidate_snapshot_revision, ordinal_map_checksum,
     representation_id, representation_revision, embedding_model_revision, graph_revision,
     ontology_revision, feature_schema_revision, feature_snapshot_checksum,
     context_manifest_checksum, topk_receipt_checksum, validation_receipt_checksum, training_eligible)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 0, false, $9::jsonb,
     $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, false)
    ON CONFLICT (receipt_sha256) DO NOTHING
    RETURNING receipt_id`;
  const values = [
    receipt.schema,
    receipt.generatedAt,
    receipt.workboardSha256,
    receipt.receiptSha256,
    receipt.poolSize,
    receipt.queued,
    receipt.previewBuilt,
    receipt.blocked,
    JSON.stringify(receipt.outcomes),
    receipt.workspaceRevision ?? null,
    receipt.sourceRevisionSetChecksum ?? null,
    receipt.candidateSnapshotRevision ?? null,
    receipt.ordinalMapChecksum ?? null,
    receipt.representationId ?? null,
    receipt.representationRevision ?? null,
    receipt.embeddingModelRevision ?? null,
    receipt.graphRevision ?? null,
    receipt.ontologyRevision ?? null,
    receipt.featureSchemaRevision ?? null,
    receipt.featureSnapshotChecksum ?? null,
    receipt.contextManifestChecksum ?? null,
    receipt.topkReceiptChecksum ?? null,
    receipt.validationReceiptChecksum ?? null,
  ];
  return { ok: true, sql, values };
}
