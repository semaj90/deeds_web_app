import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {simulatePacketRebindCasV1 as simulate} from './wave35-packet-rebind-cas-simulation-v1.mjs';
const reviews=JSON.parse(readFileSync('.tmp/review/wave35-packet-rebind-review-v1.json','utf8')).reviews;
const snapshot=r=>({packetKey:r.packetKey,sourceRef:r.sourceRef,sourceRevision:r.sourceRevision,
  expected:structuredClone(r.expected),target:structuredClone(r.target),members:structuredClone(r.members)});
test('all five reviewed packets rehearse complete transitions without writes',()=>{
  assert.equal(reviews.length,5);
  let members=0;
  for(const r of reviews) {
    const input=snapshot(r), original=structuredClone(input), result=simulate(r,input);
    assert.deepEqual(input,original);
    assert.equal(result.next.expected.workspaceRevision,r.target.workspaceRevision);
    assert.equal(result.next.expected.legacyContentHash,r.expected.legacyContentHash);
    assert.equal(result.outboxDraft.canonicalChunkIds.length,r.members.length);
    assert.equal(result.writesPerformed,false); assert.equal(result.executionAllowed,false);
    members+=result.next.members.length;
  }
  assert.equal(members,33);
});
test('rejects stale packet, changed binding, missing and changed members',()=>{
  const r=reviews[0];
  for(const mutate of [
    s=>{s.expected.bindingChecksum='changed';},s=>{s.target.bindingChecksum='changed';},
    s=>{s.members.pop();},s=>{s.members[0].expected.contentHash='changed';},
    s=>{s.members[0].membership.producer='changed';},s=>{s.members[0]=s.members[1];}
  ]) { const s=snapshot(r); mutate(s); assert.throws(()=>simulate(r,s)); }
});
test('rejects tampered review and replay against already advanced identity',()=>{
  const r=reviews[0], altered=structuredClone(r); altered.target.workspaceRevision='wrong';
  assert.throws(()=>simulate(altered,snapshot(r)),/REVIEW_INVALID/);
  const next=simulate(r,snapshot(r)).next;
  assert.throws(()=>simulate(r,{...snapshot(r),...next,target:r.target}),/PACKET_CAS_CONFLICT/);
});
test('aborts before outbox without changing the input snapshot',()=>{
  const r=reviews[0],s=snapshot(r),before=structuredClone(s);
  assert.throws(()=>simulate(r,s,{failBeforeOutbox:true}),/SIMULATED_TRANSACTION_ABORT/);
  assert.deepEqual(s,before);
  assert.equal(simulate(r,s).executionAllowed,false);
});
