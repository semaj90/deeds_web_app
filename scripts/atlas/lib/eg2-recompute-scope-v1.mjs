import { createHash } from 'node:crypto';
const sha = value => createHash('sha256').update(value).digest('hex');
const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);

// The input must come from the existing read-only source/receipt join.
// This produces a review scope only. It grants no execution or write authority.
export function bindEg2RecomputeScopeV1(proposal, row, formattedText, receipts) {
  if (proposal.action !== 'SEARCH_ORIGINAL_ARTIFACT_THEN_REQUEST_SCOPED_RECOMPUTE' ||
      !digest(proposal.expectedFp32Sha256) || !digest(proposal.inputSha256) ||
      !proposal.originalReceipt || !proposal.modelRevision || !proposal.inputRecipeRevision)
    throw Error('EG2_RECOMPUTE_RECEIPT_REQUIRED');
  if (row.chunkRowId !== proposal.chunkRowId || row.packetKey !== proposal.packetKey ||
      row.sourceRef !== proposal.sourceRef || row.sourceRevision !== proposal.sourceRevision ||
      row.workspaceRevision !== proposal.workspaceRevision || row.bindingChecksum !== proposal.bindingChecksum ||
      typeof row.chunkContent !== 'string' || sha(formattedText) !== proposal.inputSha256)
    throw Error('EG2_RECOMPUTE_SOURCE_MISMATCH');
  const receipt = receipts?.length === 1 ? receipts[0] : null;
  if (!receipt || !receipt.receiptValid || !receipt.sharedIdentityMatches ||
      !receipt.sourceIdentityMatches || !receipt.chunkAndInputMatch || !receipt.originalBindingVerified ||
      receipt.manifestChecksum !== proposal.originalReceipt ||
      receipt.inputSha256 !== proposal.inputSha256 || receipt.expectedFp32 !== proposal.expectedFp32Sha256 ||
      receipt.model !== proposal.modelRevision || receipt.representationRevision !== proposal.inputRecipeRevision ||
      receipt.chunkSha256 !== sha(row.chunkContent) || !digest(receipt.sourceFileSha256) ||
      !digest(receipt.sourceBindingChecksum))
    throw Error('EG2_RECOMPUTE_RECEIPT_MISMATCH');
  return { chunkRowId: proposal.chunkRowId, packetKey: proposal.packetKey,
    canonicalChunkId: row.canonicalChunkId, sourceRef: proposal.sourceRef,
    sourceRevision: proposal.sourceRevision, workspaceRevision: proposal.workspaceRevision,
    bindingChecksum: proposal.bindingChecksum, chunkSha256: sha(row.chunkContent),
    sourceFileSha256: receipt.sourceFileSha256, sourceBindingChecksum: receipt.sourceBindingChecksum,
    inputSha256: proposal.inputSha256, expectedFp32Sha256: proposal.expectedFp32Sha256,
    originalReceipt: proposal.originalReceipt, modelRevision: proposal.modelRevision,
    representationRevision: proposal.inputRecipeRevision };
}
