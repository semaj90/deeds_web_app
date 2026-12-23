import test from 'node:test';
import assert from 'node:assert/strict';
import { buildLineageReviewGraphV1, buildGovernedLineageWorkflowV1 } from './wave48-lineage-review-graph-v1.mjs';
const config = thread_id => ({configurable:{thread_id}});
const verify = async () => ({sourceVerified:true,sourceRevision:'source',workspaceRevision:'workspace',workspaceBindingChecksum:'binding'});
test('checkpoint requires matching review digest and never grants execution', async () => {
  const {graph,resume} = buildLineageReviewGraphV1(verify);
  const first = await graph.invoke({request:{packet:'one'}},config('one'));
  assert.deepEqual((await graph.getState(config('one'))).next,['review']);
  assert.equal((await graph.invoke(resume({approved:true,digest:'stale'}),config('one'))).decision,'REJECTED');
  const second = await graph.invoke({request:{packet:'two'}},config('two'));
  const reviewed = await graph.invoke(resume({approved:true,digest:second.digest}),config('two'));
  assert.equal(reviewed.decision,'REVIEWED_PROPOSAL');
  assert.notEqual(first.digest,second.digest);
  assert.equal(reviewed.executionGrant,undefined);
});
test('missing workspace binding refuses before review', async () => {
  const {graph} = buildLineageReviewGraphV1(async () => ({sourceVerified:true}));
  await assert.rejects(graph.invoke({request:{packet:'one'}},config('missing')),/LINEAGE_NOT_QUALIFIED/);
});

function fixture() {
  const calls = [], proof = {verified:true,receiptSha256:'a'.repeat(64)};
  let revoked = false;
  const ports = {
    discover:async () => ({source:'fixture'}), verifySource:async () => proof,
    verifyStructure:async () => proof, classify:async () => ({status:'REBIND_ELIGIBLE_READONLY'}),
    prepare:async () => ({mode:'PROPOSAL_ONLY',packet:'fixture'}),
    independentValidate:async (_,digest) => ({...proof,proposalDigest:digest}),
    resolveExecutionGrant:async (ref,digest) => revoked || ref !== 'grant-1' ? null : ({authorized:true,grantId:ref,proposalDigest:digest}),
    ...Object.fromEntries(['executeScoped','readback','reconcileProjection','replayRetrieval'].map(name =>
      [name,async () => { calls.push(name); return proof; }]))
  };
  return {ports,calls,revoke:() => { revoked = true; }};
}
test('governed workflow checkpoints before scoped execution and verifies downstream stages', async () => {
  const {ports,calls} = fixture();
  const {graph,resume} = buildGovernedLineageWorkflowV1(ports);
  const first = await graph.invoke({request:{packet:'fixture'}},config('governed'));
  assert.deepEqual(calls,[]);
  assert.deepEqual((await graph.getState(config('governed'))).next,['request_approval']);
  const final = await graph.invoke(resume({approved:true,digest:first.digest,grantRef:'grant-1'}),config('governed'));
  assert.equal(final.status,'REPLAY_VERIFIED');
  assert.deepEqual(calls,['executeScoped','readback','reconcileProjection','replayRetrieval']);
});
test('stale approval, missing proof and revoked grant cannot execute', async () => {
  const {ports,calls,revoke} = fixture();
  const {graph,resume} = buildGovernedLineageWorkflowV1(ports);
  const first = await graph.invoke({request:{}},config('stale'));
  assert.equal((await graph.invoke(resume({approved:true,digest:'stale',grantRef:'grant-1'}),config('stale'))).status,'REJECTED');
  const second = await graph.invoke({request:{}},config('revoked'));
  revoke();
  assert.equal((await graph.invoke(resume({approved:true,digest:second.digest,grantRef:'grant-1'}),config('revoked'))).status,'REJECTED');
  assert.deepEqual(calls,[]);
  const bad = buildGovernedLineageWorkflowV1({...ports,verifyStructure:async () => ({verified:true})});
  await assert.rejects(bad.graph.invoke({request:{}},config('bad')),/STRUCTURE_UNVERIFIED/);
  assert.ok(first.digest);
});
test('grant revoked after approval is refused immediately before dispatch', async () => {
  const {ports,calls} = fixture();
  let resolutions = 0;
  ports.resolveExecutionGrant = async (ref,digest) => ++resolutions === 1
    ? {authorized:true,grantId:ref,proposalDigest:digest} : null;
  const {graph,resume} = buildGovernedLineageWorkflowV1(ports);
  const first = await graph.invoke({request:{}},config('revoked-at-dispatch'));
  await assert.rejects(graph.invoke(resume({approved:true,digest:first.digest,grantRef:'grant-1'}),
    config('revoked-at-dispatch')),/EXECUTION_GRANT_STALE/);
  assert.deepEqual(calls,[]);
});
test('independent validation must bind the exact proposal digest', async () => {
  const {ports,calls} = fixture();
  ports.independentValidate = async () => ({verified:true,receiptSha256:'a'.repeat(64),proposalDigest:'stale'});
  const {graph} = buildGovernedLineageWorkflowV1(ports);
  await assert.rejects(graph.invoke({request:{}},config('bad-validation')),/VALIDATION_DIGEST_MISMATCH/);
  assert.deepEqual(calls,[]);
});
test('canonical rebuild proposals stop before rebind approval or execution', async () => {
  const {ports,calls}=fixture();
  ports.classify=async () => ({status:'CANONICAL_REBUILD_REQUIRED'});
  ports.resolveExecutionGrant=async () => { throw Error('GRANT_MUST_NOT_BE_REQUESTED'); };
  const {graph}=buildGovernedLineageWorkflowV1(ports);
  const result=await graph.invoke({request:{packet:'rebuild'}},config('rebuild-review'));
  assert.equal(result.status,'REBUILD_REVIEW_REQUIRED');
  assert.deepEqual(calls,[]);
});
