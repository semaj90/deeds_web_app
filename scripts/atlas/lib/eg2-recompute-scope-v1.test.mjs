import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { bindEg2RecomputeScopeV1 } from './eg2-recompute-scope-v1.mjs';
const sha = s => createHash('sha256').update(s).digest('hex');
function fixture() {
  const row = { chunkRowId: 'chunk', packetKey: 'packet', canonicalChunkId: 'canonical',
    sourceRef: 'file', sourceRevision: 'sha256:' + sha('file'), workspaceRevision: 'workspace',
    bindingChecksum: sha('binding'), chunkContent: 'source' };
  const proposal = { ...row, action: 'SEARCH_ORIGINAL_ARTIFACT_THEN_REQUEST_SCOPED_RECOMPUTE',
    expectedFp32Sha256: sha('vector'), inputSha256: sha('formatted'), originalReceipt: sha('receipt'),
    modelRevision: 'model', inputRecipeRevision: 'recipe' };
  const receipt = { receiptValid: true, sharedIdentityMatches: true, sourceIdentityMatches: true,
    chunkAndInputMatch: true, originalBindingVerified: true, manifestChecksum: proposal.originalReceipt,
    inputSha256: proposal.inputSha256, expectedFp32: proposal.expectedFp32Sha256, model: 'model',
    representationRevision: 'recipe', chunkSha256: sha('source'), sourceFileSha256: sha('file'),
    sourceBindingChecksum: sha('binding') };
  return { row, proposal, receipt };
}
test('binds exact source and unique verified receipt', () => {
  const { row, proposal, receipt } = fixture();
  assert.equal(bindEg2RecomputeScopeV1(proposal, row, 'formatted', [receipt]).chunkSha256, sha('source'));
  assert.throws(() => bindEg2RecomputeScopeV1(proposal, row, 'changed', [receipt]), /SOURCE_MISMATCH/);
  assert.throws(() => bindEg2RecomputeScopeV1(proposal, row, 'formatted', [receipt, receipt]), /RECEIPT_MISMATCH/);
  assert.throws(() => bindEg2RecomputeScopeV1(proposal, row, 'formatted', [{ ...receipt, receiptValid: false }]), /RECEIPT_MISMATCH/);
  assert.throws(() => bindEg2RecomputeScopeV1(proposal, { ...row, chunkContent: 'other' }, 'formatted', [receipt]), /RECEIPT_MISMATCH/);
});
