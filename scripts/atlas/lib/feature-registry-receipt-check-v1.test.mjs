import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { checkFeatureRegistryReceiptV1 } from './feature-registry-receipt-check-v1.mjs';

const bytes = Buffer.from('source');
const digest = 'sha256:' + createHash('sha256').update(bytes).digest('hex');
const request = { featureId: 'f', workspaceRevision: 'w', sourceRef: 'src', sourceRevision: digest, registryRevision: 'r', receiptId: 'receipt' };
const owners = {
  resolveAdmission: () => ({ status: 'REVIEW_SIGNATURE_VERIFIED_NOT_RUNTIME_ELIGIBLE', approval_receipt_id: 'receipt', registry_revision: 'r', registry_checksum: 'a'.repeat(64), featureIds: ['f'] }),
  resolveGrant: () => ({ ...request, allowed: true, operation: 'CHECK_FEATURE_EVIDENCE' }),
  resolveBinding: () => ({ sourceRef: 'src', workspaceRevision: 'w', sourceRevision: digest, contentDigest: digest, byteLength: bytes.length }),
  readSourceBytes: () => bytes,
};
test('checks evidence without granting execution or canonical authority', () => {
  assert.deepEqual(checkFeatureRegistryReceiptV1(request, owners), { status: 'EVIDENCE_CHECKED_NOT_ADMITTED', registryChecksum: 'a'.repeat(64), canonicalAuthority: false, writesPerformed: false });
});
test('blocks missing authority, revoked grant, substituted feature and changed bytes', () => {
  assert.equal(checkFeatureRegistryReceiptV1(request).reason, 'AUTHORITY_OWNER_REQUIRED');
  assert.equal(checkFeatureRegistryReceiptV1(request, { ...owners, resolveGrant: () => null }).reason, 'GRANT_MISMATCH');
  assert.equal(checkFeatureRegistryReceiptV1(request, { ...owners, resolveAdmission: () => ({ ...owners.resolveAdmission(), featureIds: [] }) }).reason, 'FEATURE_NOT_IN_REVIEWED_REGISTRY');
  assert.equal(checkFeatureRegistryReceiptV1(request, { ...owners, readSourceBytes: () => Buffer.from('changed') }).reason, 'BLOCKED_DIGEST_MISMATCH');
});
test('exact source reader rejects changed bytes without falling back', () => {
  const result = checkFeatureRegistryReceiptV1(request, { ...owners,
    readExactSource: () => ({ file_found: true, file_sha256: '0'.repeat(64), file_byte_length: bytes.length }),
  });
  assert.equal(result.status, 'BLOCKED');
  assert.equal(result.reason, 'BLOCKED_WORKING_TREE_DIGEST_DIFFERS_FROM_BINDING');
});
