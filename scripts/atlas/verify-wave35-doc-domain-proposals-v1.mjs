import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
const root = '.tmp/review/';
const read = n => readFileSync(root + n);
const sha = b => createHash('sha256').update(b).digest('hex');
const sourceBytes = read('wave35-external-doc-source-v1.json');
const source = JSON.parse(sourceBytes), report = JSON.parse(read('wave35-doc-domain-proposals-v1.json'));
assert.equal(report.sourceSha256, sha(sourceBytes));
assert.equal(report.producerSourceSha256, sha(readFileSync('python/atlas_external_docs.py')));
assert.equal(report.rows.length, source.rows.length);
let mapped = 0, labels = 0;
for (const [i, r] of report.rows.entries()) {
  const s = source.rows[i];
  assert.equal(r.chunkId, s.chunk_id);
  assert.equal(r.chunkSha256, sha(Buffer.from(s.text)));
  assert.equal(r.chunkSha256, s.chunk_checksum.replace(/^sha256:/, ''));
  assert.equal(r.pageRevision, s.page_revision);
  assert.equal(r.evidenceRevision, s.evidence_revision);
  assert.equal(r.status, 'PROPOSAL_ONLY');
  if (r.atlasdomCandidate !== null) {
    assert.equal(r.mappingStatus, 'MAPPED_EXACT');
    mapped++;
  }
  labels += r.ontologyLabelCandidates.length;
}
assert.equal(report.productionAdmission, false);
console.log(JSON.stringify({status:'PASS', rows:report.rows.length, mapped, ontologyLabelCandidates:labels, reviewed:0}));
