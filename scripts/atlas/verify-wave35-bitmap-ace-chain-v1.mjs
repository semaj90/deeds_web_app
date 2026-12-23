import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
const sha=b=>createHash('sha256').update(b).digest('hex');
const read=p=>readFileSync(p);
const dir='.tmp/atlas/wave35-openspec-triage-repair-v2';
const aceBytes=read(dir+'/ace-bitmap-replay-v8.json'), ace=JSON.parse(aceBytes);
const pre=JSON.parse(read('.tmp/review/wave35-triage-bitmap-prompt-preflight-v1.json'));
const graphBytes=read('.tmp/review/wave35-bitmap-source-graph-v2.json'), graph=JSON.parse(graphBytes);
const ppr=JSON.parse(read('.tmp/review/wave35-bitmap-graph-ppr-v2.json'));
const proposal=JSON.parse(read(dir+'/receipt.json'));
assert.equal(ace.taskKey,graph.taskKey);
assert.equal(ace.taskKey,proposal.taskKey);
assert.equal(ace.manifestChecksum,pre.manifestChecksum);
assert.equal(ace.promptPlanChecksum,pre.promptPlanChecksum);
assert.equal(ace.promptSha256,pre.promptSha256);
assert.deepEqual(ace.tokens,pre.tokens);
assert.equal(ace.usage.prompt_tokens,ace.tokens.tokens);
assert.ok(ace.tokens.tokens<=4096 && ppr.graphSha256===sha(graphBytes) && !ppr.graphAdmission);
assert.equal(ace.output.contextManifestChecksum,'sha256:'+ace.manifestChecksum);
assert.deepEqual(ace.output.targetCandidates,['scripts/atlas/index-openspec-task-sources-v1.test.mjs']);
for(const e of ace.evidence) assert.equal('sha256:'+sha(read(e.path)),e.sourceRevision);
const verify=JSON.parse(read('.tmp/review/wave35-triage-bitmap-ace-readback-v1.json'));
assert.equal(verify.aceSha256,sha(aceBytes));
assert.ok(verify.modelPatchScopeMatches && verify.sourceUnchanged && !verify.executionAuthorized && !verify.taskClosed);
const report={schema:'atlas.wave35.bitmap-ace-chain-readback.v1',taskKey:ace.taskKey,aceSha256:sha(aceBytes),
  graphSha256:sha(graphBytes),manifestChecksum:ace.manifestChecksum,promptPlanChecksum:ace.promptPlanChecksum,
  renderedPromptSha256:ace.tokens.promptSha256,promptSha256:ace.promptSha256,tokens:ace.tokens.tokens,
  completionTokens:ace.usage.completion_tokens,evidenceCount:ace.evidence.length,tests:verify.tests,
  sourceVerified:true,graphAdmitted:false,humanReviewRequired:true,executionAuthorized:false,
  canonicalAuthority:false,productionAdmission:false,trainingEligible:false};
writeFileSync('.tmp/review/wave35-bitmap-ace-chain-readback-v1.json',JSON.stringify(report,null,2)+String.fromCharCode(10),{flag:'wx'});
console.log(JSON.stringify(report));
