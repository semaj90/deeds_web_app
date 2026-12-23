import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {assessQualifiedBm25ResponseV1} from './lib/qualified-bm25-response-v1.mjs';
const read=p=>readFileSync('.tmp/review/'+p);
const sha=b=>createHash('sha256').update(b).digest('hex');
const auditRaw=read('goal-qualified-bm25-scope-20261220-v2.json'), audit=JSON.parse(auditRaw);
const raw=read('wave35-live-bm25-requested-v3.json'), probe=JSON.parse(raw);
const responseRaw=read('wave35-live-bm25-requested-response-v3.json'), response=JSON.parse(responseRaw);
assert.equal(probe.scopeKind,'REQUESTED_DIAGNOSTIC_ONLY');
const scope=probe.requestedScope;
const observation=audit.observations.find(r=>r.source_ref===scope.sourceRef && r.source_revision===scope.sourceRevision);
assert.ok(observation?.sourceMatches && observation.requested_bindings===1 && observation.exact_memberships===1);
assert.equal(scope.workspaceRevision,audit.requestedWorkspace);
assert.equal(sha(readFileSync(scope.sourceRef)),scope.sourceRevision.slice(7));
assert.equal(sha(JSON.stringify(response)),probe.responseDigest);
const assessment=assessQualifiedBm25ResponseV1({httpStatus:probe.httpStatus,data:response,
  scope:{source_ref:scope.sourceRef,source_revision:scope.sourceRevision,workspace_revision:scope.workspaceRevision},
  queryChecksum:'sha256:'+probe.querySha256});
assert.ok(assessment.deployedQualifiedProof && assessment.qualified===4);
const result={schema:'atlas.wave35.live-bm25-readback.v1',probeSha256:sha(raw),responseSha256:sha(responseRaw),
 auditSha256:sha(auditRaw),scope,assessment,storedWorkspaceMatches:observation.storedWorkspaceMatches,
 requestedPacketMemberships:observation.requested_packet_memberships,
 scopeAuthority:'DIAGNOSTIC_REQUESTED_WORKSPACE',workspaceAdmission:false,productionAdmission:false};
writeFileSync('.tmp/review/wave35-live-bm25-readback-v2.json',JSON.stringify(result,null,2)+String.fromCharCode(10),{flag:'wx'});
console.log(JSON.stringify(result));
