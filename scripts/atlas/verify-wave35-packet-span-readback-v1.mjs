import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { REPO_ROOT } from './connection-config.mjs';
import { readContainedSourceBytesV1 } from './lib/eg2-write-authority-guard-v1.mjs';

const sha = b => createHash('sha256').update(b).digest('hex');
const raw = readFileSync('.tmp/review/wave35-packet-span-uniqueness-v1.json');
const report = JSON.parse(raw);
const reviewBytes = readFileSync('.tmp/review/wave35-packet-rebind-review-v1.json');
const review = JSON.parse(reviewBytes);
assert.equal(report.reviewSha256, sha(reviewBytes));
assert.equal(report.packets.length, review.reviews.length);
let verified = 0, normalizedOnly = 0;
for (const p of report.packets) {
  const r = review.reviews.find(r => r.packetKey === p.packetKey);
  assert.ok(r);
  assert.equal(p.sourceRef, r.sourceRef);
  const bytes = readContainedSourceBytesV1(REPO_ROOT, p.sourceRef);
  assert.equal('sha256:' + sha(bytes), p.sourceRevision);
  const ids = new Set(r.members.map(m => m.canonicalChunkId));
  assert.equal(ids.size, p.spans.length);
  for (const span of p.spans) {
    assert.ok(ids.delete(span.chunkId));
    assert.equal(span.status, 'UNIQUE_SOURCE_SPAN');
    assert.equal(span.ranges.length, 1);
    const { start, end } = span.ranges[0];
    assert.ok(Number.isSafeInteger(start) && Number.isSafeInteger(end) && start >= 0 && end > start && end <= bytes.length);
    const original = bytes.subarray(start, end);
    const normalized = Buffer.from(original.toString('utf8').replaceAll('\r\n', '\n'));
    const candidates = [original, normalized];
    assert.ok(candidates.some(b => sha(b) === span.contentSha256));
    if (sha(original) !== span.contentSha256) normalizedOnly++;
    verified++;
  }
  assert.equal(ids.size, 0);
}
assert.equal(verified, report.counts.unique);
const out = { schema:'atlas.wave35.packet-span-readback.v1', inputSha256:sha(raw), packets:report.packets.length,
  verified, normalizedOnly, exactBytes:verified-normalizedOnly, workspaceAdmission:false,
  canonicalAuthority:false, productionAdmission:false, writesPerformed:false };
writeFileSync('.tmp/review/wave35-packet-span-readback-v1.json', JSON.stringify(out,null,2)+'\n', { flag:'wx' });
console.log(JSON.stringify(out));
