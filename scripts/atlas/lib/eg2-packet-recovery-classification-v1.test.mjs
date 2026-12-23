import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyEg2PacketRecoveryV1 as classify } from './eg2-packet-recovery-classification-v1.mjs';
const valid = { receiptCount: 1, receiptValid: true, sharedIdentityMatches: true,
  halfDigestMatches: true, fp32DigestMatches: true, sourceBindingVerified: true };
test('requires exact source, unique receipt, recipe and stored halfvec evidence', () => {
  for (const [override, expected] of [
    [{sourceBindingVerified:false}, 'SOURCE_BINDING_REQUIRED'],
    [{receiptCount:0}, 'UNIQUE_RECEIPT_REQUIRED'], [{receiptCount:2}, 'UNIQUE_RECEIPT_REQUIRED'],
    [{receiptValid:false}, 'RECIPE_OR_RECEIPT_REVIEW'], [{sharedIdentityMatches:false}, 'RECIPE_OR_RECEIPT_REVIEW'],
    [{halfDigestMatches:false}, 'STORED_HALFVEC_REVIEW'],
    [{fp32DigestMatches:false}, 'ORIGINAL_FP32_ARTIFACT_OR_AUTHORIZED_RECOMPUTE_REQUIRED'],
    [{}, 'EXACT_FP32_REUSE_PROPOSAL']
  ]) assert.equal(classify({...valid,...override}), expected);
});
