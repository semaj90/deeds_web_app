import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { buildObservationFeatureRegistry, observationFeatureChecksum } from '../../../packages/parent-atlas/src/core/observation-feature-compiler.js';
import { ORF_AST_FEATURE_DEFINITION_PROPOSAL_V1, buildOrfAstFeatureRegistryProposalEnvelopeV1 } from './orf-ast-feature-definition-proposal-v1.mjs';
import { observationFeatureReviewReceiptSigningBytesV1, type ObservationFeatureReviewReceiptV1 } from './observation-feature-registry-approval-v1.mjs';
import { checkFeatureRegistryEvidenceReadOnlyV1 } from './feature-registry-readonly-owners-v1.mjs';

test('composes signed review, scoped grant and independently reopened bytes without granting authority', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'atlas-feature-reader-'));
  const bytes = Buffer.from('export const value = 1;');
  await writeFile(path.join(root, 'source.ts'), bytes);
  const sourceRevision = 'sha256:' + createHash('sha256').update(bytes).digest('hex');
  const workspaceRevision = 'sha256:' + 'b'.repeat(64);
  const definitions = ORF_AST_FEATURE_DEFINITION_PROPOSAL_V1.map(({ feature_id, family, value_kind, description, evidence_requirements, missing_value_policy }) => ({ feature_id, family, value_kind, description, evidence_requirements, missing_value_policy }));
  const registry = buildObservationFeatureRegistry({ registryRevision: `proposal:sha256:${observationFeatureChecksum(definitions)}`, definitions });
  const proposal = buildOrfAstFeatureRegistryProposalEnvelopeV1(registry);
  const keys = generateKeyPairSync('ed25519');
  const receipt: ObservationFeatureReviewReceiptV1 = {
    schema: 'atlas.observation-feature-registry-review-receipt.v1', receipt_id: 'review:fixture', decision: 'APPROVE',
    reviewer_id: 'reviewer', reviewed_at: '2026-10-09T12:00:00Z', proposal_checksum: proposal.proposal_checksum,
    registry_revision: registry.registry_revision, registry_checksum: registry.registry_checksum, signature_algorithm: 'Ed25519',
  };
  receipt.signature = sign(null, observationFeatureReviewReceiptSigningBytesV1(receipt), keys.privateKey).toString('base64');
  const scope = { actorId: 'actor', workspaceId: 'workspace', workspaceRevision, repositoryId: 'repo', taskId: 'task', sourceRef: 'source.ts' };
  const input = {
    scope, request: { featureId: definitions[0].feature_id, workspaceRevision, sourceRef: scope.sourceRef, sourceRevision, registryRevision: registry.registry_revision, receiptId: receipt.receipt_id },
    repoRoot: root, registryArtifact: { schema: 'atlas.observation-feature-registry-approved-artifact.v1', proposal, review_receipt: receipt },
    authorizedReviewerIds: ['reviewer'], trustedApprovalReceiptChecksum: observationFeatureChecksum(receipt),
    reviewerPublicKeys: { reviewer: keys.publicKey.export({ type: 'spki', format: 'pem' }).toString() }, trustedProducerPrefixes: ['fixture:'],
    db: { async query(sql: string) {
      if (sql.includes('atlas_actor_workspace_source_grants_v1')) return { rows: [{ actor_id: 'actor', workspace_id: 'workspace', workspace_revision: workspaceRevision, repository_id: 'repo', task_id: 'task', operation_scope: 'ATLAS_TASK_EVIDENCE_READ', grant_revision: 'sha256:' + 'c'.repeat(64), permitted_source_refs: ['source.ts'], status: 'GRANTED', issued_at: '2020-01-01', expires_at: '2099-01-01', revoked_at: null }] };
      if (sql.includes('atlas_workspace_source_bindings')) return { rows: [{ canonical_source_ref: 'source.ts', workspace_revision: workspaceRevision, source_revision: sourceRevision, content_digest: sourceRevision, byte_length: bytes.length, producer_revision: 'fixture:1', binding_checksum: 'fixture:binding' }] };
      throw new Error('UNEXPECTED_QUERY');
    } },
  };
  const result = await checkFeatureRegistryEvidenceReadOnlyV1(input);
  assert.equal(result.status, 'EVIDENCE_CHECKED_NOT_ADMITTED');
  assert.equal(result.writesPerformed, false);
  assert.equal((await checkFeatureRegistryEvidenceReadOnlyV1({ ...input, request: { ...input.request, sourceRef: 'other.ts' } })).status, 'BLOCKED');
  await writeFile(path.join(root, 'source.ts'), 'changed');
  assert.equal((await checkFeatureRegistryEvidenceReadOnlyV1(input)).status, 'BLOCKED');
});
