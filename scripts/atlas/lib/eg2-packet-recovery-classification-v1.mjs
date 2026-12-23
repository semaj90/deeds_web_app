/** Classify evidence for a proposed recovery. No status grants write authority. */
export function classifyEg2PacketRecoveryV1({ receiptCount, receiptValid, sharedIdentityMatches,
  halfDigestMatches, fp32DigestMatches, sourceBindingVerified }) {
  if (!sourceBindingVerified) return 'SOURCE_BINDING_REQUIRED';
  if (receiptCount !== 1) return 'UNIQUE_RECEIPT_REQUIRED';
  if (!receiptValid || !sharedIdentityMatches) return 'RECIPE_OR_RECEIPT_REVIEW';
  if (!halfDigestMatches) return 'STORED_HALFVEC_REVIEW';
  if (fp32DigestMatches) return 'EXACT_FP32_REUSE_PROPOSAL';
  return 'ORIGINAL_FP32_ARTIFACT_OR_AUTHORIZED_RECOMPUTE_REQUIRED';
}
