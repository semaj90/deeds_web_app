import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { REPO_ROOT } from './connection-config.mjs';
import { readContainedSourceBytesV1 } from './lib/eg2-write-authority-guard-v1.mjs';

const sha = b => createHash('sha256').update(b).digest('hex');
const read = p => readFileSync('.tmp/review/' + p);
const reviewBytes = read('wave35-packet-rebind-review-v1.json');
const spansBytes = read('wave35-packet-span-uniqueness-v1.json');
const readback = JSON.parse(read('wave35-packet-span-readback-v1.json'));
const review = JSON.parse(reviewBytes), spans = JSON.parse(spansBytes);
assert.equal(spans.reviewSha256, sha(reviewBytes));
assert.equal(readback.inputSha256, sha(spansBytes));
assert.equal(readback.exactBytes, spans.counts.members);
assert.equal(readback.normalizedOnly, 0);
assert.equal(review.reviews.length, spans.packets.length);
const packets = review.reviews.map(r => {
  const p = spans.packets.find(p => p.packetKey === r.packetKey);
  assert.ok(p && p.sourceRef === r.sourceRef && p.sourceRevision === r.sourceRevision);
  const source = readContainedSourceBytesV1(REPO_ROOT, r.sourceRef);
  assert.equal('sha256:' + sha(source), r.sourceRevision);
  const members = r.members.map(m => {
    const matches = p.spans.filter(s => s.chunkId === m.canonicalChunkId);
    assert.equal(matches.length, 1);
    const s = matches[0];
    assert.equal(s.status, 'UNIQUE_SOURCE_SPAN');
    assert.equal(s.exactOccurrences, 1);
    const { start, end } = s.ranges[0];
    assert.equal(sha(source.subarray(start,end)), s.contentSha256);
    return { ...m, sourceSpan: { startByte:start, endByte:end, sha256:s.contentSha256, encoding:'UTF8' } };
  });
  assert.equal(members.length, p.spans.length);
  return { packetKey:r.packetKey, sourceRef:r.sourceRef, sourceRevision:r.sourceRevision,
    expected:r.expected, target:r.target, members, reviewChecksum:r.reviewChecksum,
    requiredApproval:r.requiredApproval, executionAllowed:false };
});
const proposal = { schema:'atlas.wave35.span-bound-review.v1', reviewSha256:sha(reviewBytes),
  spanEvidenceSha256:sha(spansBytes), targetWorkspace:packets[0].target.workspaceRevision,
  packets, blockers:['GRAPH_REVISION_UNPROVEN','PRODUCER_REVISION_UNRESOLVED',
    'REPRESENTATION_REVISION_UNPROVEN','FEATURE_REVISION_UNPROVEN','EXECUTION_GRANT_REQUIRED'],
  canonicalAuthority:false, productionAdmission:false, trainingEligible:false, writesPerformed:false };
assert.ok(packets.every(p => p.target.workspaceRevision === proposal.targetWorkspace));
const output = { ...proposal, proposalChecksum:sha(JSON.stringify(proposal)) };
writeFileSync('.tmp/review/wave35-span-bound-review-v1.json', JSON.stringify(output,null,2)+'\n', {flag:'wx'});
console.log(JSON.stringify({ packets:packets.length, members:packets.reduce((n,p)=>n+p.members.length,0),
  proposalChecksum:output.proposalChecksum, executionAllowed:false }));
