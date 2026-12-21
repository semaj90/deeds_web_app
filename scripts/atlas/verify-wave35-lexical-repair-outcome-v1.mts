import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { buildLearningOutcomeV1, LearningOutcomeV1Schema } from '../../sveltekit-frontend/src/lib/server/atlas/agentic/contracts/learning-outcome-v1.ts';

const sha = (v: string | Buffer) => createHash('sha256').update(v).digest('hex');
const receiptPath = '.tmp/atlas/wave35-lexical-score-repair-v1/receipt.json';
const receiptBytes = readFileSync(receiptPath);
const receipt = JSON.parse(receiptBytes.toString());
if (!receipt.proven || receipt.results.before.exitCode !== 1 || receipt.results.after.exitCode !== 0)
  throw Error('REPLAY_NOT_PROVEN');
const taskFile = readFileSync(receipt.taskSource, 'utf8');
if (!taskFile.includes('**FC-07 — Qualify one lexical vote and one semantic vote.**')) throw Error('TASK_MISSING');
for (const [relative, digest] of Object.entries(receipt.sourceSha256)) {
  const current = readFileSync('sveltekit-frontend/src/lib/server/' + relative);
  if (sha(current) !== digest) throw Error('SOURCE_CHANGED:' + relative);
}
const scorerPath = 'sveltekit-frontend/src/lib/server/retrieval/candidate-scorer.ts';
const head = execFileSync('git', ['show', 'HEAD:' + scorerPath], { encoding: 'utf8' });
const before = readFileSync('.tmp/atlas/wave35-lexical-score-repair-v1/before/retrieval/candidate-scorer.ts','utf8');
if (head.replace(/\r\n/g,'\n') !== before.replace(/\r\n/g,'\n')) throw Error('BASELINE_NOT_HEAD');
const diff = execFileSync('git', ['diff','--',scorerPath,
  'sveltekit-frontend/src/lib/server/retrieval/candidate-scorer.spec.ts',
  'sveltekit-frontend/src/lib/server/retrieval/canonical-rerank-executor.ts',
  'sveltekit-frontend/src/lib/server/retrieval/canonical-rerank-executor.test.ts'], {encoding:'utf8'});
if (!diff.includes('candidate.bm25Score') || !diff.includes('postgres_bm25')) throw Error('DIFF_MISSING');
const outcome = LearningOutcomeV1Schema.parse(buildLearningOutcomeV1({
  taskId:'FC-07', executionId:'wave35-lexical-score-repair-v1', repairAttemptId:'wave35-lexical-score-repair-v1',
  toolName:'isolated-cpu-regression-replay', transportResultClass:'success', success:true,
  recoveryAttempted:true, validator:{passed:true, validatorRevision:'wave35-lexical-replay-v1'},
  taskCompleted:false, evidenceRefs:['sha256:' + sha(receiptBytes),'sha256:' + sha(diff)],
}));
const result = {schema:'atlas.wave35.lexical-repair-outcome.v1', taskId:'FC-07',
  scope:'BM25 provenance guard only', taskSourceSha256:sha(taskFile), baselineMatchesHead:true,
  receiptSha256:sha(receiptBytes), diffSha256:sha(diff), outcome,
  independentReviewRequired:true, taskClosed:false, canonicalAuthority:false, productionAdmission:false, trainingEligible:false};
writeFileSync('.tmp/atlas/wave35-lexical-score-repair-v1/repair.patch',diff);
writeFileSync('.tmp/atlas/wave35-lexical-score-repair-v1/outcome.json',JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify({baselineMatchesHead:true, schemaValid:true, diffSha256:sha(diff)}));
