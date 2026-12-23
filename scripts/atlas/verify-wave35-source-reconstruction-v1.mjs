import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { REPO_ROOT } from './connection-config.mjs';
import { readContainedSourceBytesV1 } from './lib/eg2-write-authority-guard-v1.mjs';

const sha = b => 'sha256:' + createHash('sha256').update(b).digest('hex');
const raw = readFileSync('.tmp/review/wave35-source-reconstruction-proposal-v1.json');
const proposal = JSON.parse(raw);
const overlap = readFileSync('.tmp/review/wave35-historical-workspace-overlap-v1.json');
const sourceReport = JSON.parse(overlap);
if (proposal.schema !== 'atlas.wave35.source-reconstruction-proposal.v1' || proposal.inputSha256 !== sha(overlap)
  || proposal.workspace !== sourceReport.workspace || proposal.canonicalAuthority !== false
  || proposal.writesPerformed !== false || !Array.isArray(proposal.proposals)
  || new Set(proposal.proposals.map(p => p.packetKey)).size !== proposal.proposals.length) throw Error('PROPOSAL_BINDING_INVALID');
let chunks = 0;
const packets = proposal.proposals.map(p => {
  if (p.status !== 'SOURCE_CHUNK_PROPOSAL_ONLY') throw Error('UNQUALIFIED_PACKET');
  const matches = sourceReport.rows.filter(r => r.packet_key === p.packetKey);
  if (matches.length !== 1 || matches[0].source_ref !== p.sourceRef || matches[0].source_revision !== p.sourceRevision
    || matches[0].packet_workspace !== p.historicalWorkspace || p.targetWorkspace !== proposal.workspace
    || matches[0].disposition !== 'CANONICAL_REBUILD_REQUIRED') throw Error('PACKET_BINDING_MISMATCH');
  const bytes = Buffer.from(readContainedSourceBytesV1(REPO_ROOT, p.sourceRef));
  if (sha(bytes) !== p.sourceRevision) throw Error('SOURCE_DRIFTED');
  const intervals = [];
  for (const observation of p.observations) {
    const s = observation.span;
    if (!s || !Number.isSafeInteger(s.startByte) || !Number.isSafeInteger(s.endByte)
      || s.startByte < 0 || s.endByte <= s.startByte || s.endByte > bytes.length) throw Error('SPAN_INVALID');
    const slice = bytes.subarray(s.startByte, s.endByte);
    if (sha(slice) !== observation.contentSha256 || sha(slice) !== s.sourceSpanDigest) throw Error('SPAN_DIGEST_MISMATCH');
    intervals.push([s.startByte, s.endByte]);
    chunks++;
  }
  if (!p.observations.length) throw Error('EMPTY_CHUNKS');
  let end = 0, covered = 0;
  for (const [start, stop] of intervals.sort((a, b) => a[0] - b[0])) {
    covered += Math.max(0, stop - Math.max(start, end));
    end = Math.max(end, stop);
  }
  return { packetKey: p.packetKey, verifiedChunks: p.observations.length, sourceBytes: bytes.length,
    coveredBytes: covered, uncoveredBytes: bytes.length - covered };
});
const receipt = { schema: 'atlas.wave35.source-reconstruction-readback.v1', proposalSha256: sha(raw),
  packets, verifiedChunks: chunks, canonicalAuthority: false, productionAdmission: false, writesPerformed: false };
writeFileSync('.tmp/review/wave35-source-reconstruction-readback-v1.json', JSON.stringify(receipt, null, 2) + '\n');
console.log(JSON.stringify({ packets: packets.length, verifiedChunks: chunks }));
