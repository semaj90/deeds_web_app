import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
const root = '.tmp/review/';
const read = name => readFileSync(root + name);
const json = name => JSON.parse(read(name).toString('utf8'));
const sha = bytes => 'sha256:' + createHash('sha256').update(bytes).digest('hex');
const artifact = json('wave35-diagnostic-query-payloads-v1.json');
const receipt = json('wave35-query-payload-contract-check-v2.json');
const proposal = json('wave35-query-feature-proposal-v2-source-bound.json');
const trace = json('wave35-feature-producer-trace-v2.json');
assert.equal(sha(read('wave35-diagnostic-query-payloads-v1.json')), receipt.payloadArtifactSha256);
assert.equal(artifact.persistenceAuthorized, false);
assert.equal(artifact.ordinalMap.candidates.length, 64);
assert.equal(artifact.payloads.length, 64);
const originals = new Map(proposal.rows.map(r => [r.canonicalId, r]));
const traces = new Map(trace.rows.map(r => [r.canonicalId, r]));
const remap = new Map(receipt.ordinalRemap.map(r => [r.diagnosticOrdinal, r]));
let available = 0;
for (const [i, p] of artifact.payloads.entries()) {
  const c = artifact.ordinalMap.candidates[i], original = originals.get(p.canonicalId);
  assert.ok(original && traces.has(p.canonicalId));
  assert.equal(c.candidateOrdinal, i);
  assert.equal(p.candidateOrdinal, i);
  assert.equal(c.canonicalId, original.canonicalId);
  assert.equal(c.packetKey, original.packetKey);
  assert.equal(p.packetKey, original.packetKey);
  assert.equal(p.sourceRevision, original.sourceRevision);
  assert.equal(p.workspaceRevision, original.workspaceRevision);
  assert.equal(remap.get(i).originalOrdinal, original.ordinal);
  assert.equal(p.featureMaskU16, original.featureMaskU16 & ~15);
  for (const [j, name] of proposal.featureNames.entries()) {
    const expected = j >= 4 ? original.observations[name] : null;
    assert.equal(p.featureValues[j], expected);
    assert.equal(Boolean(p.featureMaskU16 & (1 << j)), expected !== null);
    if (expected !== null) available++;
  }
}
console.log(JSON.stringify({status: 'PASS', rows: 64, available, canonicalAdmission: false}));
