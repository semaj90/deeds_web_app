import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { REPO_ROOT } from './connection-config.mjs';
import { readContainedSourceBytesV1 } from './lib/eg2-write-authority-guard-v1.mjs';

const sha = b => createHash('sha256').update(b).digest('hex');
const planBytes = readFileSync('.tmp/review/wave48-structural-rebuild-proposal-v2.json');
const plan = JSON.parse(planBytes);
const report = JSON.parse(readFileSync('.tmp/review/wave48-chunk-identity-proposal-v1.json'));
if (report.schema !== 'atlas.wave48.chunk-identity-proposal.v1' || report.mode !== 'PROPOSAL_ONLY' ||
    report.planSha256 !== sha(planBytes) || report.packetSetSha256 !== sha(JSON.stringify(report.packets)) ||
    report.packets.length !== 8 || new Set(report.packets.map(p=>p.packetKey)).size !== 8 ||
    report.canonicalWrites !== false || report.canonicalAuthority !== false ||
    report.productionAdmission !== false || report.trainingEligible !== false) throw Error('REPORT_BINDING');
const ids = new Set(), projectionIds = new Set();
for (const packet of report.packets) {
  const row = plan.results.find(r=>r.packetKey===packet.packetKey);
  if (!row || packet.sourceRef!==row.sourceRef || packet.sourceRevision!==row.sourceRevision ||
      packet.historicalWorkspace!==row.historicalWorkspace || packet.sourceNamespace!==null ||
      packet.chunks.length!==row.units.length) throw Error('PACKET_BINDING');
  const bytes = readContainedSourceBytesV1(REPO_ROOT,row.sourceRef);
  if (`sha256:${sha(bytes)}`!==row.sourceRevision) throw Error('SOURCE_DRIFT');
  for (const [i,c] of packet.chunks.entries()) {
    const u = row.units[i], content = bytes.subarray(u.startByte,u.endByte);
    const hex = sha(`fullrepo-rev:v1:${row.sourceRef}:${row.sourceRevision}:${i}`).slice(0,32).split('');
    hex[12]='4'; hex[16]=((parseInt(hex[16],16)&3)|8).toString(16);
    const h=hex.join(''), expected=[h.slice(0,8),h.slice(8,12),h.slice(12,16),h.slice(16,20),h.slice(20)].join('-');
    if (c.ordinal!==i || c.canonicalChunkId!==`fullrepo:${row.sourceRef}@${row.sourceRevision}:${i}` ||
        c.proposedQdrantId!==expected || c.chunkRowId!==null || c.startByte!==u.startByte || c.endByte!==u.endByte ||
        c.sourceSpanSha256!==sha(content) || c.sourceSpanSha256!==u.contentSha256 ||
        c.proposedContentHash!==sha(`${row.sourceRef}:${i}:${content.toString('utf8')}`) ||
        ids.has(c.canonicalChunkId) || projectionIds.has(c.proposedQdrantId)) throw Error('CHUNK_BINDING');
    ids.add(c.canonicalChunkId); projectionIds.add(c.proposedQdrantId);
  }
}
console.log(JSON.stringify({verifiedPackets:report.packets.length,verifiedChunkIdentities:ids.size,
  uniqueProjectionIdentities:projectionIds.size,liveDatabaseRechecked:false,executionEligible:0}));
