import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { buildAceContextPacketV1 } from '../../sveltekit-frontend/src/lib/server/atlas/agentic/hermes-adaptive-pipeline-v1.js';

const base = '.tmp/review/wave48-postgresql-local-index-v1';
const sha = (b: string | Buffer) => createHash('sha256').update(b).digest('hex');
const read = (p: string) => JSON.parse(readFileSync(p, 'utf8'));
const report = read(base + '/ace-full-readback-v1.json');
const receipt = read(base + '/receipt.json');
const raw = readFileSync(base + '/pages.ndjson');
if (sha(raw) !== receipt.pagePayloadSha256 || report.packet.sourceRevision !== 'sha256:' + receipt.sourceSha256)
  throw Error('SOURCE_BINDING');
const pages = new Map(raw.toString('utf8').trimEnd().split('\n').map(line => {
  const p = JSON.parse(line);
  return [p.page, p] as const;
}));
for (const e of report.packet.evidence) {
  const page = pages.get(e.page);
  if (!page || !Buffer.from(page.text).subarray(e.startByte,e.endByte).equals(Buffer.from(e.text)) || sha(e.text) !== e.sha256)
    throw Error('SPAN_BINDING');
}
const primary = report.packet.evidence.find((e: any) => e.ref === report.proposal.evidenceRef);
if (!primary) throw Error('REFERENCE_BINDING');
// Confidence is uncalibrated, so no positive confidence is asserted.
const packet = buildAceContextPacketV1({
  runId: 'pdf-wave48-' + receipt.sourceSha256.slice(0,16),
  sourceRef: primary.ref, conceptId: report.packet.domainConcept, confidenceScore: 0,
  rawEvidence: JSON.stringify({ query: report.packet.query, evidence: report.packet.evidence,
    ontologyRevision: report.packet.ontologyRevision, authority: 'PROPOSAL_ONLY' })
});
writeFileSync(base + '/ace-context-packet-v1.json', JSON.stringify(packet,null,2) + '\n', {flag:'wx'});
console.log(JSON.stringify({packetChecksum:packet.packetChecksum, injectionSanitized:packet.injectionSanitized}));
