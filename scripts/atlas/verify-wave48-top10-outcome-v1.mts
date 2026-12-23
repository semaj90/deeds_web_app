import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { buildLearningOutcomeV1, LearningOutcomeV1Schema } from '../../sveltekit-frontend/src/lib/server/atlas/agentic/contracts/learning-outcome-v1.js';
const dir = '.tmp/atlas/wave48-top10-isolated-v5';
const hash = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const receiptBytes = readFileSync(dir + '/receipt.json');
const receipt = JSON.parse(receiptBytes.toString());
const patch = readFileSync(dir + '/repair.patch');
if (hash(patch) !== receipt.patchSha256 || receipt.after.exitCode !== 0 ||
    receipt.proposedTestsAgainstOriginal.exitCode === 0 || !receipt.canonicalFilesUnchanged) throw Error('INVALID_REPLAY');
for (const f of receipt.files) {
  const scratch = readFileSync(dir + '/workspace/' + f.path);
  if (hash(readFileSync(f.path)) !== f.proposedSha256 || hash(scratch) !== f.scratchSha256 ||
      hash(Buffer.from(scratch.toString().replaceAll('\r\n','\n'))) !== f.normalizedSha256) throw Error('SOURCE_DRIFT');
}
const board = JSON.parse(readFileSync('.tmp/review/wave48-workboard-audit-v1.json','utf8'));
const tasks = board.openTop10Tasks.filter((t: {text:string}) => /^TOP10-07\b/.test(t.text));
if (tasks.length !== 1) throw Error('TASK_AMBIGUOUS');
const outcome = LearningOutcomeV1Schema.parse(buildLearningOutcomeV1({
  taskId: tasks[0].taskKey, executionId:'wave48-top10-isolated-v5', repairAttemptId:'wave48-top10-isolated-v5',
  toolName:'isolated-node-test', transportResultClass:'success', success:true, recoveryAttempted:true,
  validator:{passed:true,validatorRevision:'wave48-top10-readback-v1'}, taskCompleted:false,
  evidenceRefs:['sha256:' + hash(receiptBytes),'sha256:' + hash(patch)]
}));
const proposal = {schema:'atlas.wave48.top10-learning-proposal.v1', outcome, task:tasks[0],
  scope:'ISOLATED_DIAGNOSTIC_RERANK', executionGrant:null, canonicalTaskClosed:false,
  humanReviewRequired:true, canonicalAuthority:false, productionAdmission:false, trainingEligible:false};
writeFileSync(dir + '/learning-outcome-v1.json', JSON.stringify(proposal,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({task:outcome.taskId,result:outcome.resultClass,trainingEligible:false}));
