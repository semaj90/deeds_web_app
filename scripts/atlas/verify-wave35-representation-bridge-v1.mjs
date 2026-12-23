import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { proposeEg2RegistryRepresentationRevisionV1 } from './lib/eg2-turbo8-projection-input-contract-v1.mjs';
const read = p => readFileSync('.tmp/review/' + p);
const sha = b => createHash('sha256').update(b).digest('hex');
const raw = read('wave35-representation-bridge-audit-v1.json'), a = JSON.parse(raw);
const proposal = read('wave35-span-bound-review-v1.json'), input = read('wave35-rebind-eg2-input-v1.json');
assert.equal(a.proposalSha256,sha(proposal));
assert.equal(a.embeddingInputSha256,sha(input));
assert.equal(a.registryDigest,proposeEg2RegistryRepresentationRevisionV1(a.registry));
const packets = JSON.parse(proposal).packets, observations = JSON.parse(input).results.flatMap(r=>r.members);
assert.equal(a.rows.length,packets.length);
let matches=0;
for (const row of a.rows) {
  const p=packets.find(p=>p.packetKey===row.packetKey);
  assert.ok(p);
  assert.deepEqual(row.checks.map(c=>c.chunkRowId).sort(),p.members.map(m=>m.chunkRowId).sort());
  for (const c of row.checks) {
    const o=observations.filter(o=>o.chunkRowId===c.chunkRowId);
    assert.equal(o.length,1);
    assert.ok(o[0].inputMatches && o[0].vectorValid && o[0].sourceRevisionMatches && !o[0].inputTruncated);
    assert.ok(c.representationMatches && c.modelMatches && c.inputMatches && c.inputNotTruncated && c.priorVectorValid);
    matches++;
  }
  assert.equal(row.integerToDigestBinding,'UNPROVEN');
}
assert.equal(matches,a.matchingEmbeddingMetadata);
assert.equal(a.bridgeAuthority,false);
const result={schema:'atlas.wave35.representation-bridge-readback.v1',inputSha256:sha(raw),
  packets:a.rows.length,matchingEmbeddingMetadata:matches,legacyZeroPackets:a.rows.filter(r=>r.packetIntegerRevision===0).length,
  registryDigest:a.registryDigest,integerDigestBridgeProven:false,productionAdmission:false,writesPerformed:false};
writeFileSync('.tmp/review/wave35-representation-bridge-readback-v1.json',JSON.stringify(result,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify(result));
