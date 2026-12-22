import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { buildLearningOutcomeV1, LearningOutcomeV1Schema } from '../../sveltekit-frontend/src/lib/server/atlas/agentic/contracts/learning-outcome-v1.js';

const dir = '.tmp/atlas/wave35-openspec-triage-repair-v2';
const read = (p: string) => readFileSync(p);
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const ontology = process.argv.includes('--diagnostic-ontology');
const taskPpr = process.argv.includes('--diagnostic-task-ppr');
const proofPath = taskPpr ? '.tmp/review/wave35-triage-task-ppr-ace-readback-v1.json' : ontology ? '.tmp/review/wave35-triage-ontology-ace-readback-v1.json' : '.tmp/review/wave35-triage-bidirectional-ace-readback-v1.json';
const proof = JSON.parse(read(proofPath).toString());
const acePath = dir + (taskPpr ? '/ace-task-ppr-replay-v7.json' : ontology ? '/ace-ontology-replay-v6.json' : '/ace-bidirectional-replay-v5.json');
const ace = JSON.parse(read(acePath).toString());
const proposal = JSON.parse(read(dir + '/receipt.json').toString());
if (proof.aceSha256 !== sha(read(acePath)) || proof.patchSha256 !== sha(read(dir + '/repair.patch')) ||
    proof.taskKey !== proposal.taskKey || ace.taskKey !== proposal.taskKey ||
    proof.sourceUnchanged !== true || !proof.tests.includes('# fail 0') ||
    proof.semanticReview !== 'HUMAN_REVIEW_REQUIRED' || proof.executionAuthorized || proof.taskClosed) {
  throw Error('LEARNING_PROOF_INVALID');
}
const evidencePaths = [proofPath, acePath, dir + '/repair.patch', dir + '/receipt.json'];
const outcome = LearningOutcomeV1Schema.parse(buildLearningOutcomeV1({
  taskId: proposal.taskKey, executionId: 'wave35-bidirectional-v5', repairAttemptId: 'wave35-bidirectional-v5',
  toolName: 'isolated-node-test', transportResultClass: 'success', success: true, recoveryAttempted: true,
  validator: { passed: true, validatorRevision: 'wave35-bidirectional-readback-v1' }, taskCompleted: false,
  evidenceRefs: evidencePaths.map(p => 'sha256:' + sha(read(p)))
}));
const result = { schema: 'atlas.wave35.bidirectional-learning-proposal.v1', taskKey: proposal.taskKey,
  outcome, evidencePaths, semanticReview: 'HUMAN_REVIEW_REQUIRED', executionGrant: null,
  canonicalTargetUnchanged: true, taskClosed: false, canonicalAuthority: false,
  productionAdmission: false, trainingEligible: false, writesPerformed: false };
writeFileSync(dir + (taskPpr ? '/task-ppr-learning-proposal-v1.json' : ontology ? '/ontology-learning-proposal-v1.json' : '/bidirectional-learning-proposal-v1.json'), JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify({ taskKey: result.taskKey, taskClosed: false, evidenceCount: evidencePaths.length }));
