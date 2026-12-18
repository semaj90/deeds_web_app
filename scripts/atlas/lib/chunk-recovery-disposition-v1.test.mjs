import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyChunkRecoveryV1 } from './chunk-recovery-disposition-v1.mjs';

const base = {sourceVerified:true,bindingVerified:true,identityUnique:true,storedWorkspace:'old',
  targetWorkspace:'new',sourceRevision:'source',boundSourceRevision:'source',
  embeddingPresent:true,embeddingInputMatches:true,chunkerRevision:'fullrepo-v1'};
test('only independently verified rows are proposed for binding', () => {
  assert.equal(classifyChunkRecoveryV1(base),'BIND');
  assert.equal(classifyChunkRecoveryV1({...base,storedWorkspace:'new'}),'REUSE');
  for (const change of [{sourceVerified:false},{bindingVerified:false},{identityUnique:false},
    {sourceRevision:'stale'},{chunkerRevision:null}]) {
    assert.equal(classifyChunkRecoveryV1({...base,...change}),'REVIEW');
  }
  assert.equal(classifyChunkRecoveryV1({...base,embeddingInputMatches:false}),'REEMBED');
});
