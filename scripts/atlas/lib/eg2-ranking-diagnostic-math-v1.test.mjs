import test from 'node:test';
import assert from 'node:assert/strict';
import {cosineV1, recallV1} from './eg2-ranking-diagnostic-math-v1.mjs';
test('cosine handles normalization and opposing vectors',()=>{
  assert.equal(cosineV1([2,0],[3,0]),1);
  assert.equal(cosineV1([1,0],[-1,0]),-1);
  assert.equal(cosineV1([1,0],[0,1]),0);
});
test('invalid vector values fail closed',()=>{
  for(const [a,b] of [[[],[]],[[1],[1,2]],[[0],[1]],[[NaN],[1]],[[Infinity],[1]]])
    assert.throws(()=>cosineV1(a,b));
});
test('recall uses reference size and rejects duplicate identities',()=>{
  assert.equal(recallV1(['a','b'],['b','c']),.5);
  assert.equal(recallV1(['a'],[]),0);
  assert.throws(()=>recallV1([],[]));
  assert.throws(()=>recallV1(['a'],['a','a']));
  assert.throws(()=>recallV1(['a','a'],['a']));
});
