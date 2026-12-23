import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { dryRunCodeSourceRevisionPacket } from '../../sveltekit-frontend/src/lib/server/atlas/identity/code-source-revision-packet-dry-run.js';
import { REPO_ROOT } from './connection-config.mjs';
import { readContainedSourceBytesV1 } from './lib/eg2-write-authority-guard-v1.mjs';

const sha = (b: string | Buffer) => createHash('sha256').update(b).digest('hex');
const read = (p: string) => readFileSync('.tmp/review/' + p);
const bridgeBytes = read('wave35-representation-bridge-audit-v1.json');
const bridge = JSON.parse(bridgeBytes.toString());
const proposalBytes = read('wave35-span-bound-review-v1.json');
const proposal = JSON.parse(proposalBytes.toString());
assert.equal(bridge.proposalSha256, sha(proposalBytes));
assert.equal(bridge.bridgeAuthority, false);
const rows = bridge.rows.map((row: any) => {
  const packet = proposal.packets.find((p: any) => p.packetKey === row.packetKey);
  assert.ok(packet);
  const bytes = readContainedSourceBytesV1(REPO_ROOT, packet.sourceRef);
  assert.equal('sha256:' + sha(bytes), packet.sourceRevision);
  const sourceContent = new TextDecoder('utf-8', { fatal:true, ignoreBOM:true }).decode(bytes);
  // Exercise the actual packet owner with the observed integer. No inferred version is supplied.
  const result = dryRunCodeSourceRevisionPacket({ packetKey:packet.packetKey, sourceRef:packet.sourceRef,
    sourceContent, workspaceRevision:packet.target.workspaceRevision, representationId:'semantic_768',
    representationRevision:row.packetIntegerRevision });
  assert.equal(result.status, 'BLOCKED');
  assert.ok(result.errors.includes('INVALID_REPRESENTATION_REVISION'));
  return { packetKey:packet.packetKey, observedIntegerRevision:row.packetIntegerRevision,
    registryDigest:bridge.registryDigest, status:result.status, errors:result.errors,
    sourceDigest:result.revision?.contentDigest ?? null };
});
assert.equal(rows.length, proposal.packets.length);
const report = { schema:'atlas.wave35.packet-revision-refusal.v1', bridgeSha256:sha(bridgeBytes),
  rows, blocked:rows.length, inferredIntegerRevision:false, canonicalWrites:false, productionAdmission:false };
writeFileSync('.tmp/review/wave35-packet-revision-refusal-v1.json',JSON.stringify(report,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({ packets:rows.length, blocked:report.blocked, inferredIntegerRevision:false }));
