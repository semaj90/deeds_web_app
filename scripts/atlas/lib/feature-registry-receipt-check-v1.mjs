import { verifySourceBytesAgainstBindingV1, verifyBindingAgainstExactReaderV1 } from './source-binding-resolver-v1.mjs';

/** Read-only check. Resolvers must come from trusted authority owners, never request data. */
export function checkFeatureRegistryReceiptV1(input, owners = {}) {
  const blocked = (reason) => ({ status: 'BLOCKED', reason, canonicalAuthority: false, writesPerformed: false });
  if (!input || !['featureId', 'workspaceRevision', 'sourceRef', 'sourceRevision', 'registryRevision', 'receiptId'].every(
    (key) => typeof input[key] === 'string' && input[key].trim().length > 0,
  )) return blocked('IDENTITY_REQUIRED');
  if (typeof owners.resolveAdmission !== 'function' || typeof owners.resolveGrant !== 'function' ||
      typeof owners.resolveBinding !== 'function' ||
      (typeof owners.readSourceBytes !== 'function' && typeof owners.readExactSource !== 'function')) return blocked('AUTHORITY_OWNER_REQUIRED');
  try {
    const admission = owners.resolveAdmission(input.receiptId);
    if (!admission || admission.status !== 'REVIEW_SIGNATURE_VERIFIED_NOT_RUNTIME_ELIGIBLE' ||
        admission.approval_receipt_id !== input.receiptId || admission.registry_revision !== input.registryRevision ||
        !/^[a-f0-9]{64}$/.test(admission.registry_checksum ?? '')) return blocked('ADMISSION_UNVERIFIED');
    const grant = owners.resolveGrant(input);
    if (!grant || grant.allowed !== true || grant.featureId !== input.featureId ||
        grant.workspaceRevision !== input.workspaceRevision || grant.registryRevision !== input.registryRevision ||
        grant.receiptId !== input.receiptId || grant.sourceRef !== input.sourceRef || grant.sourceRevision !== input.sourceRevision ||
        grant.operation !== 'CHECK_FEATURE_EVIDENCE') return blocked('GRANT_MISMATCH');
    if (!Array.isArray(admission.featureIds) || !admission.featureIds.includes(input.featureId)) return blocked('FEATURE_NOT_IN_REVIEWED_REGISTRY');
    const binding = owners.resolveBinding({ workspaceRevision: input.workspaceRevision, sourceRef: input.sourceRef });
    if (!binding || binding.sourceRef !== input.sourceRef || binding.workspaceRevision !== input.workspaceRevision ||
        binding.sourceRevision !== input.sourceRevision) return blocked('SOURCE_BINDING_MISMATCH');
    // A configured exact reader must succeed; never fall back to another source on failure.
    const verified = typeof owners.readExactSource === 'function'
      ? verifyBindingAgainstExactReaderV1(binding, owners.readExactSource(binding))
      : verifySourceBytesAgainstBindingV1(binding, owners.readSourceBytes(binding));
    if (!verified.verified) return blocked(verified.status);
    return { status: 'EVIDENCE_CHECKED_NOT_ADMITTED', registryChecksum: admission.registry_checksum,
      canonicalAuthority: false, writesPerformed: false };
  } catch { return blocked('AUTHORITY_READ_FAILED'); }
}
