import test from 'node:test';
import assert from 'node:assert/strict';
import { bindExternalDocFtsScoreV1 } from './external-doc-fts-score-binding-v1.mjs';
const candidate = {chunkId:'c',pageId:'p',sourceRevision:'sha256:'+'a'.repeat(64),chunkEvidenceRevision:'sha256:'+'b'.repeat(64),
  chunkChecksum:'c'.repeat(64),startByte:2,endByte:6};
const frozen = {chunkId:'c',pageId:'p',ordinal:0,pageEvidenceRevision:candidate.sourceRevision,chunkEvidenceRevision:candidate.chunkEvidenceRevision,
  chunkDigest:'sha256:'+candidate.chunkChecksum,startByte:2,endByte:6,issues:[]};
test('binds score only to matching frozen identity',()=>{
  assert.equal(bindExternalDocFtsScoreV1(candidate,frozen,0.5).lexicalScore,0.5);
  for(const key of ['chunkId','pageId','pageEvidenceRevision','chunkEvidenceRevision','chunkDigest','startByte','endByte'])
    assert.equal(bindExternalDocFtsScoreV1(candidate,{...frozen,[key]:'stale'},0.5).lexicalScore,null);
});
test('missing or invalid score remains null',()=>{
  for(const score of [undefined,null,NaN,Infinity,-1,0])
    assert.equal(bindExternalDocFtsScoreV1(candidate,frozen,score).lexicalScore,null);
  assert.equal(bindExternalDocFtsScoreV1(candidate,{...frozen,issues:['bad']},1).sourceRevisionMatch,false);
});
