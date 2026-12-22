import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { buildLearningOutcomeV1, LearningOutcomeV1Schema } from '../../sveltekit-frontend/src/lib/server/atlas/agentic/contracts/learning-outcome-v1.js';

const dir = '.tmp/atlas/wave35-openspec-triage-repair-v2';
const read = (p: string) => readFileSync(p);
const sha = (b: string | Buffer) => createHash('sha256').update(b).digest('hex');
const proposal = JSON.parse(read(dir + '/receipt.json').toString());
const ace = JSON.parse(read(dir + '/ace-retrieval-replay.json').toString());
const retrieval = JSON.parse(read(dir + '/retrieval.json').toString());
const proof = JSON.parse(read(dir + '/fixture-sensitivity.json').toString());
if (ace.taskKey !== proposal.taskKey || retrieval.taskKey !== proposal.taskKey || ace.tokens.tokens > 4096 || proof.results.length !== 3 ||
    proof.results.some((r: any) => r.exitCode !== 1) || sha(read(dir + '/repair.patch')) !== proposal.patchSha256 ||
    sha(read(proposal.taskSource)) !== proposal.taskSourceSha256) throw Error('PROOF_BINDING_INVALID');
for (const e of ace.evidence) if ('sha256:' + sha(read(e.path)) !== e.sourceRevision) throw Error('EVIDENCE_DRIFT:' + e.path);
const original = read('scripts/atlas/index-openspec-task-sources-v1.test.mjs');
if (sha(original.toString().replaceAll('\r\n', '\n')) !== proposal.originalSha256) throw Error('CANONICAL_TARGET_CHANGED');
const run = spawnSync(process.execPath, ['--test', dir + '/applied.test.mjs'], { encoding: 'utf8', timeout: 60000 });
if (run.status !== 0 || !/# fail 0\b/.test(run.stdout)) throw Error('INDEPENDENT_TEST_FAILED');
const outcome = LearningOutcomeV1Schema.parse(buildLearningOutcomeV1({ taskId: proposal.taskKey,
  executionId: 'wave35-triage-v2', repairAttemptId: 'wave35-triage-v2', toolName: 'isolated-node-test',
  transportResultClass: 'success', success: true, recoveryAttempted: true,
  validator: { passed: true, validatorRevision: 'wave35-triage-independent-v2' }, taskCompleted: false,
  evidenceRefs: ['receipt.json', 'repair.patch', 'ace-retrieval-replay.json', 'retrieval.json', 'fixture-sensitivity.json', 'source-readback.json'].map(p => 'sha256:' + sha(read(dir + '/' + p))) }));
const result = { schema: 'atlas.wave35.triage-execution-readback.v2', taskKey: proposal.taskKey,
  patchSha256: proposal.patchSha256, aceSha256: sha(read(dir + '/ace-retrieval-replay.json')), tokens: ace.tokens.tokens,
  tests: run.stdout.match(/^# (?:tests|pass|fail) .*$/gm), mutationGuards: 3, canonicalTargetUnchanged: true,
  outcome, executionGrant: null, taskClosed: false, independentHumanReview: false,
  canonicalAuthority: false, productionAdmission: false, trainingEligible: false };
writeFileSync(dir + '/execution-readback.json', JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify({ taskKey: result.taskKey, tests: result.tests, tokens: result.tokens, taskClosed: false }));
