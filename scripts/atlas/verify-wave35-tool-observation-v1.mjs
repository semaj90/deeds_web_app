import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';

const read = path => readFileSync(path);
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const researchBytes = read('.tmp/review/wave35-live-deep-research-v1.json');
const research = JSON.parse(researchBytes);
const repairBytes = read('.tmp/atlas/wave35-openspec-triage-repair-v2/execution-readback.json');
const repair = JSON.parse(repairBytes);
const aceBytes = read('.tmp/review/wave35-triage-import-ace-readback-v2.json');
const ace = JSON.parse(aceBytes);
assert.equal(research.status, 'LIVE_BOUNDED_READ_PROVEN');
assert.equal(research.outputVerified, true);
assert.equal(research.repairReceiptSha256, sha(repairBytes));
assert.equal(research.aceReadbackSha256, sha(aceBytes));
assert.equal(research.taskKey, repair.taskKey);
assert.equal(research.taskKey, ace.taskKey);
assert.equal(repair.patchSha256, ace.patchSha256);
assert.equal(research.observations.toolCalls, 1);
assert.equal(research.observations.reads, 1);
assert.equal(repair.taskClosed, false);
assert.equal(repair.executionGrant, null);

const result = {
  schema: 'atlas.wave35.tool-observation-readback.v1',
  sourceSha256: sha(researchBytes), repairSha256: sha(repairBytes), aceSha256: sha(aceBytes),
  taskKey: research.taskKey, toolName: 'read_repair_receipt',
  sample: { requests: 1, observedInvocations: 1, verifiedReceiptReads: 1,
    observedInvocationFrequency: 1, scope: 'ONE_BOUNDED_RESEARCH_REQUEST' },
  executionSuccess: { verified: true, basis: 'PINNED_RECEIPT_READ_AND_OUTPUT_CHECK' },
  executionUtility: null, processFit: null, historicalSuccessRate: null,
  limitations: ['No independently reviewed task utility or process-fit label',
    'One bounded request does not establish corpus-wide frequency or historical success'],
  canonicalAuthority: false, productionAdmission: false, trainingEligible: false, writesPerformed: false
};
writeFileSync('.tmp/review/wave35-tool-observation-readback-v1.json', JSON.stringify(result,null,2)+'\n', { flag:'wx' });
console.log(JSON.stringify({ taskKey: result.taskKey, sample: result.sample, utility: null, processFit: null }));
