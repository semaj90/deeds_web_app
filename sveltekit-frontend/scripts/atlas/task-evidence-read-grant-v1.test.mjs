import test from 'node:test';
import assert from 'node:assert/strict';
import { verifyTaskEvidenceReadGrantV1, TASK_EVIDENCE_READ_OPERATION_SCOPE_V1 } from
  '../../src/lib/server/atlas/authorization/task-evidence-read-grant-v1.ts';

const now = new Date('2026-12-02T20:00:00.000Z');
const args = {
  actorId: 'actor-1', workspaceId: 'workspace-1', workspaceRevision: 'sha256:'+'a'.repeat(64),
  repositoryId: 'repo-1', taskId: 'task-1', sourceRef: 'src/evidence.ts',
};
const row = (extra={}) => ({
  actor_id: args.actorId, workspace_id: args.workspaceId, workspace_revision: args.workspaceRevision,
  repository_id: args.repositoryId, task_id: args.taskId,
  operation_scope: TASK_EVIDENCE_READ_OPERATION_SCOPE_V1,
  permitted_source_refs: [args.sourceRef], grant_revision: 'sha256:'+'b'.repeat(64),
  status: 'GRANTED', issued_at: '2026-12-01T20:00:00Z',
  expires_at: '2026-12-03T20:00:00Z', revoked_at: null, ...extra,
});
const db = (rows, onQuery=()=>{}) => ({
  query: async (sql, params) => { onQuery(sql,params); return {rows}; }
});

test('exact scoped row authorizes source; does not write', async () => {
  let sql='', params=[];
  const result=await verifyTaskEvidenceReadGrantV1(db([row()], (s,p)=>{sql=s;params=p}),args,now);
  assert.equal(result.status,'TASK_SOURCE_READ_AUTHORIZED');
  assert.equal(result.authorized,true);assert.equal(result.writesPerformed,false);
  assert.match(sql,/task_id = \$5 AND operation_scope = \$6/);
  assert.equal(params.at(-1),'ATLAS_TASK_EVIDENCE_READ');
});
test('unscoped grant never satisfies scoped query', async () => {
  const result=await verifyTaskEvidenceReadGrantV1(db([]),args,now);
  assert.equal(result.reason,'GRANT_NOT_FOUND');
});
test('EG2 write scope cannot authorize task evidence reading', async () => {
  const result=await verifyTaskEvidenceReadGrantV1(db([row({operation_scope:'EG2_CANONICAL_EMBEDDING_WRITE'})]),args,now);
  assert.equal(result.reason,'GRANT_ROW_INVALID');
});
test('actor, task, repository, workspace must match exactly',async()=>{
  for (const [key,value] of [['task_id','task-2'],['actor_id','actor-2'],['repository_id','repo-2'],
    ['workspace_revision','sha256:'+'c'.repeat(64)]]) {
    assert.equal((await verifyTaskEvidenceReadGrantV1(db([row({[key]:value})]),args,now)).reason,'GRANT_ROW_INVALID');
  }
});
test('denied, revoked, expired, and future-issued grants block',async()=>{
  for (const change of [{status:'DENIED'},{revoked_at:'2026-12-02T18:00:00Z'},
    {expires_at:'2026-12-01T00:00:00Z'},{issued_at:'2026-12-03T00:00:00Z'}]) {
    assert.equal((await verifyTaskEvidenceReadGrantV1(db([row(change)]),args,now)).reason,'GRANT_NOT_ACTIVE');
  }
});
test('missing and invalid expiries block',async()=>{
  for (const expires_at of [null,undefined,'not-a-date']) {
    assert.equal((await verifyTaskEvidenceReadGrantV1(db([row({expires_at})]),args,now)).reason,'GRANT_ROW_INVALID');
  }
});
test('exact source member only, never prefix or wildcard',async()=>{
  for (const refs of [['src'], ['*'], ['src/evidence.tsx']]) {
    assert.equal((await verifyTaskEvidenceReadGrantV1(db([row({permitted_source_refs:refs})]),args,now)).reason,'GRANT_SOURCE_NOT_PERMITTED');
  }
});
test('malformed row, query failure, missing provider block',async()=>{
  assert.equal((await verifyTaskEvidenceReadGrantV1(db([{}]),args,now)).reason,'GRANT_ROW_INVALID');
  assert.equal((await verifyTaskEvidenceReadGrantV1({query:async()=>{throw Error('offline')}},args,now)).reason,'GRANT_QUERY_FAILED');
  assert.equal((await verifyTaskEvidenceReadGrantV1(null,args,now)).reason,'INVALID_SCOPE_INPUT');
});
test('path traversal, absolute ref, malformed workspace revision block',async()=>{
  for(const ref of ['/tmp/nope','../secret','C:\\outside\\secret','*','']) {
    assert.equal((await verifyTaskEvidenceReadGrantV1(db([row()]),{...args,sourceRef:ref},now)).reason,'INVALID_SCOPE_INPUT');
  }
  assert.equal((await verifyTaskEvidenceReadGrantV1(db([row()]),{...args,workspaceRevision:'workspace:v1'},now)).reason,'INVALID_SCOPE_INPUT');
});
