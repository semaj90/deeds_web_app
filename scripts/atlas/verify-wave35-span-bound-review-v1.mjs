import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { REPO_ROOT } from './connection-config.mjs';
import { readContainedSourceBytesV1 } from './lib/eg2-write-authority-guard-v1.mjs';

const sha = b => createHash('sha256').update(b).digest('hex');
const read = p => readFileSync('.tmp/review/' + p);
const raw = read('wave35-span-bound-review-v1.json');
const { proposalChecksum, ...proposal } = JSON.parse(raw);
assert.equal(sha(JSON.stringify(proposal)), proposalChecksum);
const original = read('wave35-packet-rebind-review-v1.json');
const evidence = read('wave35-packet-span-uniqueness-v1.json');
assert.equal(proposal.reviewSha256, sha(original));
assert.equal(proposal.spanEvidenceSha256, sha(evidence));
const reviews = JSON.parse(original).reviews;
assert.equal(proposal.packets.length, reviews.length);
let count = 0;
for (const p of proposal.packets) {
  const r = reviews.find(r => r.packetKey === p.packetKey);
  assert.ok(r && r.reviewChecksum === p.reviewChecksum);
  assert.deepEqual(p.expected, r.expected);
  assert.deepEqual(p.target, r.target);
  assert.equal(p.target.workspaceRevision, proposal.targetWorkspace);
  const source = readContainedSourceBytesV1(REPO_ROOT, p.sourceRef);
  assert.equal('sha256:' + sha(source), p.sourceRevision);
  assert.equal(p.members.length, r.members.length);
  const seen = new Set();
  for (const m of p.members) {
    assert.ok(!seen.has(m.canonicalChunkId)); seen.add(m.canonicalChunkId);
    const originalMember = r.members.find(x => x.canonicalChunkId === m.canonicalChunkId);
    const { sourceSpan, ...rest } = m;
    assert.deepEqual(rest, originalMember);
    assert.equal(sourceSpan.encoding, 'UTF8');
    assert.ok(Number.isSafeInteger(sourceSpan.startByte) && Number.isSafeInteger(sourceSpan.endByte) &&
      sourceSpan.startByte >= 0 && sourceSpan.endByte > sourceSpan.startByte && sourceSpan.endByte <= source.length);
    assert.equal(sha(source.subarray(sourceSpan.startByte, sourceSpan.endByte)), sourceSpan.sha256);
    count++;
  }
  assert.equal(p.executionAllowed, false);
}
assert.equal(proposal.canonicalAuthority, false);
assert.equal(proposal.productionAdmission, false);
assert.equal(proposal.writesPerformed, false);
const result = { schema:'atlas.wave35.span-bound-review-readback.v1', inputSha256:sha(raw),
  packets:proposal.packets.length, members:count, exactSourceSpansVerified:true,
  executionAllowed:false, blockers:proposal.blockers, canonicalAuthority:false, productionAdmission:false, writesPerformed:false };
writeFileSync('.tmp/review/wave35-span-bound-review-readback-v1.json', JSON.stringify(result,null,2)+'\n', {flag:'wx'});
console.log(JSON.stringify(result));
