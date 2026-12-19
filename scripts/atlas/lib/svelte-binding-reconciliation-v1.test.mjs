import test from 'node:test';
import assert from 'node:assert/strict';
import { reconcileSvelteBindingEvidenceV1 as reconcile } from './svelte-binding-reconciliation-v1.mjs';
const proposal = {rows:[{chunkRowId:'a',disposition:'BIND_PROPOSAL'},{chunkRowId:'b',disposition:'BIND_PROPOSAL'}]};
const membership = {results:[{chunkRowId:'b',status:'REVIEW_FROZEN_MEMBERSHIP'},{chunkRowId:'a',status:'HISTORICAL_MEMBERSHIP_VERIFIED'}]};
const eg2 = {results:[{chunkRowId:'a',status:'HISTORICAL_EG2_RECEIPT_VERIFIED'},{chunkRowId:'b',status:'REVIEW_FP32_DIGEST'}]};
test('joins by identity and keeps admission separate', () => {
  assert.deepEqual(reconcile(proposal,membership,eg2).map(r=>r.disposition),['TARGET_ADMISSION_REVIEW','REVIEW']);
});
test('rejects missing and duplicate identities', () => {
  assert.throws(()=>reconcile(proposal,{results:membership.results.slice(1)},eg2),/COHORT_IDENTITY_MISMATCH/);
  assert.throws(()=>reconcile(proposal,membership,{results:[eg2.results[0],eg2.results[0]]}),/DUPLICATE_OR_MISSING/);
});
