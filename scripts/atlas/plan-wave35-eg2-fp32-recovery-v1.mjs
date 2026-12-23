import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { classifyEg2PacketRecoveryV1 } from './lib/eg2-packet-recovery-classification-v1.mjs';
const sha = data => createHash('sha256').update(data).digest('hex');
const inputPath = '.tmp/review/wave35-eg2-packet-binding-readonly-v13.json';
const raw = readFileSync(inputPath);
const audit = JSON.parse(raw);
if (audit.schema !== 'atlas.wave35.eg2-packet-binding-readonly.v1' || audit.writesPerformed !== false ||
    audit.productionAdmission !== false || audit.results.length !== 8 ||
    new Set(audit.results.map(x => x.chunkRowId)).size !== 8) throw Error('RECOVERY_INPUT_INVALID');
const proposals = audit.results.map(x => {
  const identity = x.receiptIdentity?.[0];
  const classification = classifyEg2PacketRecoveryV1({
    receiptCount: x.fp32ReceiptCheck?.matchingReceipts ?? 0,
    receiptValid: identity?.receiptValid === true, sharedIdentityMatches: identity?.sharedIdentityMatches === true,
    halfDigestMatches: !!identity && identity.expectedHalf === identity.actualHalf,
    fp32DigestMatches: (x.fp32ReceiptCheck?.matchingDigests ?? 0) === 1,
    sourceBindingVerified: identity ? identity.sourceIdentityMatches === true && identity.chunkAndInputMatch === true : true
  });
  return { chunkRowId: x.chunkRowId, packetKey: x.packetKey ?? null, sourceRef: x.sourceRef ?? null,
    sourceRevision: x.sourceRevision ?? null, workspaceRevision: x.workspaceRevision ?? null,
    bindingChecksum: x.bindingChecksum ?? null, classification,
    inputSha256: identity?.inputSha256 ?? null, expectedFp32Sha256: identity?.expectedFp32 ?? null,
    originalReceipt: identity?.manifestChecksum ?? null, modelRevision: identity?.model ?? null,
    inputRecipeRevision: identity?.representationRevision ?? null,
    action: classification === 'ORIGINAL_FP32_ARTIFACT_OR_AUTHORIZED_RECOMPUTE_REQUIRED'
      ? 'SEARCH_ORIGINAL_ARTIFACT_THEN_REQUEST_SCOPED_RECOMPUTE' : 'REVIEW_ONLY' };
});
const proposal = { schema: 'atlas.wave35.eg2-fp32-recovery-plan.v1', inputSha256: sha(raw),
  registryRevision: audit.registryRevision, proposals, requiredApproval: 'SCOPED_EG2_RECOMPUTE_AND_SEPARATE_WRITE',
  writesPerformed: false, gpuExecuted: false, productionAdmission: false };
if (!process.argv[2]) throw Error('OUTPUT_PATH_REQUIRED');
writeFileSync(process.argv[2], JSON.stringify(proposal, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({ proposals: proposals.length,
  recomputeReview: proposals.filter(x => x.action !== 'REVIEW_ONLY').length, writes: 0 }));
