import { createHash } from 'node:crypto';
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const sha = b => createHash('sha256').update(b).digest('hex');
const base = '.tmp/review';
const read = name => readFileSync(`${base}/${name}`);
const packetBytes = read('wave48-top10-task-ace-v2.json');
const packet = JSON.parse(packetBytes);
const synthesis = JSON.parse(read('wave48-top10-task-synthesis-v3.json'));
const board = JSON.parse(read('wave48-workboard-audit-v1.json'));
const root = realpathSync(process.cwd());
const fail = reason => { throw Error(reason); };
if (synthesis.packetSha256 !== sha(packetBytes) || synthesis.task !== packet.task.taskKey ||
    !board.openTop10Tasks.some(t => t.taskKey === packet.task.taskKey && t.text === packet.task.text) ||
    synthesis.promptTokens < 1 || synthesis.promptTokens > 4096 || synthesis.finishReason !== 'stop' ||
    !packet.evidence.some(e => e.ref === synthesis.proposal?.evidenceId) ||
    typeof synthesis.proposal?.recommendation !== 'string' || !synthesis.proposal.recommendation.trim()) fail('PACKET_BINDING');
for (const e of packet.evidence) {
  const file = realpathSync(path.resolve(root, e.sourceRef));
  if (!file.startsWith(root + path.sep)) fail('SOURCE_SCOPE');
  const bytes = readFileSync(file);
  if (!Number.isSafeInteger(e.startByte) || !Number.isSafeInteger(e.endByte) || e.startByte < 0 ||
      e.endByte <= e.startByte || e.endByte > bytes.length) fail('SPAN_RANGE');
  const span = bytes.subarray(e.startByte, e.endByte);
  if (`sha256:${sha(bytes)}` !== e.sourceRevision || sha(span) !== e.spanSha256 ||
      !span.equals(Buffer.from(e.excerpt)) || e.ref !== 'proposal-evidence:' + sha(JSON.stringify([
        e.sourceRef,e.sourceRevision,e.startByte,e.endByte,e.spanSha256]))) fail('SOURCE_BINDING');
}
const report = { schema:'atlas.top10-task-independent-readback.v1', task:packet.task.taskKey,
  packetSha256:sha(packetBytes), synthesisSha256:sha(read('wave48-top10-task-synthesis-v3.json')),
  verifiedSourceSpans:packet.evidence.length, promptTokens:synthesis.promptTokens,
  citedEvidence:synthesis.proposal.evidenceId, semanticReview:'PENDING', executionAuthorized:false,
  workspaceAdmission:false, graphAdmission:false, canonicalAuthority:false, productionAdmission:false, trainingEligible:false };
writeFileSync(`${base}/wave48-top10-task-independent-readback-v3.json`, JSON.stringify(report,null,2)+'\n', {flag:'wx'});
console.log(JSON.stringify({task:report.task, verifiedSourceSpans:report.verifiedSourceSpans, promptTokens:report.promptTokens}));
