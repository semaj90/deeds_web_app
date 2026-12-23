import test from 'node:test';
import assert from 'node:assert/strict';
import { measureDeclarationCoverageV1 as measure } from './wave35-historical-span-coverage-v1.mjs';
test('merges overlaps and clips to declaration',()=>{
  assert.deepEqual(measure(10,30,[{startByte:5,endByte:19},{startByte:15,endByte:24},
    {startByte:27,endByte:40}]),{totalBytes:20,coveredBytes:17,missingBytes:3,gaps:[[24,27]]});
});
test('reports empty coverage and rejects invalid coordinates',()=>{
  assert.deepEqual(measure(10,20,[]),{totalBytes:10,coveredBytes:0,missingBytes:10,gaps:[[10,20]]});
  assert.throws(()=>measure(0,1,[{startByte:2,endByte:1}]));
  assert.throws(()=>measure(1,1,[]));
});
