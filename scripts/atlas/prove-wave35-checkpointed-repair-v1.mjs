import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';

const requireFrontend = createRequire(resolve('sveltekit-frontend/package.json'));
const lg = await import(pathToFileURL(requireFrontend.resolve('@langchain/langgraph')).href);
const { Annotation, StateGraph, MemorySaver, interrupt, Command, START, END } = lg;
const dir = '.tmp/atlas/wave35-openspec-triage-repair-v2';
const sha = b => createHash('sha256').update(b).digest('hex');
const read = p => readFileSync(p);
const receipt = JSON.parse(read(dir + '/receipt.json'));
const execution = JSON.parse(read(dir + '/execution-readback.json'));
const target = 'scripts/atlas/index-openspec-task-sources-v1.test.mjs';
const canonicalBefore = sha(read(target));
const state = Annotation.Root({ digest: Annotation(), verified: Annotation(), review: Annotation() });
const config = id => ({ configurable: { thread_id: id } });
const graph = new StateGraph(state)
  .addNode('verify_evidence', async () => {
    if (sha(read(dir + '/repair.patch')) !== receipt.patchSha256 || execution.patchSha256 !== receipt.patchSha256 ||
        sha(read(receipt.taskSource)) !== receipt.taskSourceSha256 ||
        sha(read(target).toString('utf8').replaceAll('\r\n', '\n')) !== receipt.originalSha256)
      throw Error('REPAIR_EVIDENCE_STALE');
    const test = spawnSync(process.execPath, ['--test', dir + '/applied.test.mjs'], { encoding: 'utf8', timeout: 60000 });
    if (test.status !== 0 || !/# fail 0\b/.test(test.stdout)) throw Error('ISOLATED_TEST_FAILED');
    const digest = sha(JSON.stringify([receipt.taskKey, receipt.taskSourceSha256, receipt.patchSha256,
      canonicalBefore, execution.aceSha256]));
    return { digest, verified: true, review: 'PENDING' };
  })
  .addNode('await_review', s => {
    const decision = interrupt({ kind: 'REPAIR_REVIEW_ONLY', digest: s.digest });
    return { review: decision?.approved === true && decision.digest === s.digest ? 'REVIEWED' : 'REJECTED' };
  })
  .addEdge(START, 'verify_evidence').addEdge('verify_evidence', 'await_review').addEdge('await_review', END)
  .compile({ checkpointer: new MemorySaver() });

const pending = await graph.invoke({}, config('wave35-repair-reject'));
const checkpoint = await graph.getState(config('wave35-repair-reject'));
if (!pending.verified || !checkpoint.next.includes('await_review')) throw Error('CHECKPOINT_MISSING');
const rejected = await graph.invoke(new Command({ resume: { approved: true, digest: 'stale' } }), config('wave35-repair-reject'));
if (rejected.review !== 'REJECTED') throw Error('STALE_REVIEW_ACCEPTED');
const fresh = await graph.invoke({}, config('wave35-repair-review'));
const reviewed = await graph.invoke(new Command({ resume: { approved: true, digest: fresh.digest } }), config('wave35-repair-review'));
if (reviewed.review !== 'REVIEWED' || sha(read(target)) !== canonicalBefore) throw Error('REVIEW_OR_SOURCE_CHANGED');
const report = { schema: 'atlas.wave35.checkpointed-repair.v1', taskKey: receipt.taskKey,
  patchSha256: receipt.patchSha256, canonicalBefore, canonicalAfter: sha(read(target)),
  checkpointNext: checkpoint.next, staleDecision: rejected.review, simulatedDecision: reviewed.review,
  digest: fresh.digest, humanApproval: false, executionGrant: null, taskClosed: false,
  canonicalAuthority: false, productionAdmission: false, trainingEligible: false };
const bytes = JSON.stringify(report, null, 2) + '\n';
writeFileSync('.tmp/review/wave35-checkpointed-repair-v1.json', bytes);
console.log(JSON.stringify({ task: report.taskKey, stale: report.staleDecision, simulated: report.simulatedDecision, sha256: sha(bytes) }));
