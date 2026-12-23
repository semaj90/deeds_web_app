import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { REPO_ROOT } from './connection-config.mjs';
import { readContainedSourceBytesV1 } from './lib/eg2-write-authority-guard-v1.mjs';

const sha = b => createHash('sha256').update(b).digest('hex');
const read = path => readFileSync(`.tmp/review/${path}`);
const planBytes = read('wave48-structural-rebuild-proposal-v2.json');
const plan = JSON.parse(planBytes);
const report = JSON.parse(read('wave48-rebuild-cas-review-v1.json'));
const receipt = JSON.parse(read('wave48-structural-rebuild-readback-v2.json'));
if (report.schema !== 'atlas.wave48.rebuild-cas-review.v1' || report.mode !== 'PROPOSAL_ONLY' ||
    report.planSha256 !== sha(planBytes) || receipt.proposalSha256 !== sha(planBytes) ||
    report.proposalSha256 !== sha(JSON.stringify(report.proposals)) ||
    report.proposals.length !== 8 || plan.results.length !== 8 ||
    new Set(report.proposals.map(p => p.packetKey)).size !== 8 ||
    report.writesPerformed !== false || report.canonicalAuthority !== false ||
    report.productionAdmission !== false || report.trainingEligible !== false || report.trustedWorkspaceRevision !== null)
  throw Error('REPORT_BINDING');
let units = 0;
for (const p of report.proposals) {
  const row = plan.results.find(r => r.packetKey === p.packetKey);
  if (!row || p.executionEligible !== false || p.expectedOld.sourceRef !== row.sourceRef ||
      p.expectedOld.sourceRevision !== row.sourceRevision || p.expectedOld.workspaceRevision !== row.historicalWorkspace ||
      p.expectedOld.lineageBindingChecksum !== row.workspaceBindingChecksum || p.expectedOld.membershipCount !== 0 ||
      p.expectedOld.matchingChunkCount !== 0 || p.proposedRebuild.sourceRevision !== row.sourceRevision ||
      p.proposedRebuild.historicalWorkspace !== row.historicalWorkspace ||
      p.proposedRebuild.sourceSpanSetSha256 !== sha(JSON.stringify(row.units)) ||
      p.proposedRebuild.unitCount !== row.units.length) throw Error('PACKET_PROPOSAL_BINDING');
  const bytes = readContainedSourceBytesV1(REPO_ROOT, row.sourceRef);
  if (`sha256:${sha(bytes)}` !== row.sourceRevision) throw Error('SOURCE_DRIFT');
  let end = 0;
  for (const u of row.units) {
    if (!Number.isSafeInteger(u.startByte) || !Number.isSafeInteger(u.endByte) || u.startByte < end ||
        u.endByte <= u.startByte || u.endByte > bytes.length || /\S/u.test(bytes.subarray(end,u.startByte).toString('utf8')) ||
        sha(bytes.subarray(u.startByte,u.endByte)) !== u.contentSha256 || u.tokenCount < 1 || u.tokenCount > 512)
      throw Error('SPAN_BINDING');
    end = u.endByte;
    units++;
  }
  if (/\S/u.test(bytes.subarray(end).toString('utf8'))) throw Error('UNCOVERED_SOURCE');
}
if (units !== receipt.units) throw Error('UNIT_COUNT');
console.log(JSON.stringify({verifiedPackets:8,verifiedUnits:units,executionEligible:0,liveDatabaseRechecked:false}));
