import { checkFeatureRegistryReceiptV1 } from './feature-registry-receipt-check-v1.mjs';
import { createSourceBindingResolverV1 } from './source-binding-resolver-v1.mjs';
import { validateApprovedObservationFeatureRegistryArtifactV1 } from './observation-feature-registry-approval-v1.mjs';
import { verifyTaskEvidenceReadGrantV1 } from '../../../sveltekit-frontend/src/lib/server/atlas/authorization/task-evidence-read-grant-v1.js';
import { createWorkspaceExactPromotionSourceReader } from '../../../packages/parent-atlas/src/core/exact-promotion-workspace-source-reader.js';

type Db = NonNullable<Parameters<typeof verifyTaskEvidenceReadGrantV1>[0]>;
type Scope = Parameters<typeof verifyTaskEvidenceReadGrantV1>[1];
type Request = { featureId: string; workspaceRevision: string; sourceRef: string; sourceRevision: string; registryRevision: string; receiptId: string };

/** Server composition only. Scope must come from an authenticated host; trust material from its trusted registry configuration. */
export async function checkFeatureRegistryEvidenceReadOnlyV1(input: {
  request: Request; scope: Scope; db: Db; repoRoot: string;
  registryArtifact: unknown; authorizedReviewerIds: readonly string[];
  trustedApprovalReceiptChecksum: string; reviewerPublicKeys: Readonly<Record<string, string>>;
  trustedProducerPrefixes: readonly string[];
}) {
  const blocked = (reason: string) => ({ status: 'BLOCKED', reason, canonicalAuthority: false, writesPerformed: false });
  try {
    const { request, scope } = input;
    if (!Array.isArray(input.trustedProducerPrefixes) || input.trustedProducerPrefixes.length === 0) return blocked('TRUSTED_PRODUCER_REQUIRED');
    if (request.workspaceRevision !== scope.workspaceRevision || request.sourceRef !== scope.sourceRef) return blocked('SCOPE_MISMATCH');
    const grant = await verifyTaskEvidenceReadGrantV1(input.db, scope);
    if (grant.status !== 'TASK_SOURCE_READ_AUTHORIZED') return blocked('GRANT_UNVERIFIED');
    const approval = validateApprovedObservationFeatureRegistryArtifactV1({
      artifact: input.registryArtifact, authorizedReviewerIds: input.authorizedReviewerIds,
      trustedApprovalReceiptChecksum: input.trustedApprovalReceiptChecksum, reviewerPublicKeys: input.reviewerPublicKeys,
    });
    if (approval.status !== 'REVIEW_SIGNATURE_VERIFIED_NOT_RUNTIME_ELIGIBLE') return blocked('ADMISSION_UNVERIFIED');
    const artifact = input.registryArtifact as { proposal: { registry: { definitions: { feature_id: string }[] } } };
    const featureIds = artifact.proposal.registry.definitions.map(d => d.feature_id);
    if (approval.approval_receipt_id !== request.receiptId || approval.registry_revision !== request.registryRevision || !featureIds.includes(request.featureId)) return blocked('REGISTRY_BINDING_MISMATCH');
    const { rows } = await input.db.query(`SELECT canonical_source_ref, workspace_revision, source_revision, content_digest,
      byte_length, producer_revision, binding_checksum FROM public.atlas_workspace_source_bindings
      WHERE repo_id = $1 AND workspace_revision = $2 AND canonical_source_ref = $3 LIMIT 2`,
      [scope.repositoryId, scope.workspaceRevision, scope.sourceRef]);
    const resolveBinding = createSourceBindingResolverV1(() => rows, { trustedProducerPrefixes: input.trustedProducerPrefixes });
    const binding = resolveBinding(request);
    if (!binding || binding.sourceRevision !== request.sourceRevision || binding.byteLength === null || !Number.isSafeInteger(binding.byteLength) || binding.byteLength < 0) return blocked('SOURCE_BINDING_MISMATCH');
    const reader = createWorkspaceExactPromotionSourceReader(input.repoRoot);
    const readback = await reader({ source_ref: binding.sourceRef, span_start: 0, span_end: 0 });
    return checkFeatureRegistryReceiptV1(request, {
      resolveAdmission: () => ({ ...approval, featureIds }),
      // This grants only the read already checked by the task-scoped PostgreSQL owner.
      resolveGrant: () => ({ ...request, allowed: grant.authorized, operation: 'CHECK_FEATURE_EVIDENCE' }),
      resolveBinding: () => binding,
      readExactSource: () => readback,
    });
  } catch { return blocked('AUTHORITY_READ_FAILED'); }
}
