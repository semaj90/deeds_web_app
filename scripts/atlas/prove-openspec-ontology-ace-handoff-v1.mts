import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve, relative } from 'node:path';
import { resolveTrustedWorkspaceAuthorityV1 } from '../../sveltekit-frontend/src/lib/server/retrieval/trusted-workspace-authority-v1.js';
import { OntologyLinkedTupleV1Schema } from '../../sveltekit-frontend/src/lib/server/atlas/contracts/ontology-linked-tuple-v1.js';

const root = process.cwd();
const input = resolve(root, '.tmp/review/goal933-multiroot-obo-mentions-20261221-v2/source-mention-tuples.json');
const output = resolve(root, '.tmp/review/goal933-ontology-ace-handoff-20261221-v1.json');
if (relative(resolve(root, '.tmp/review'), output).startsWith('..')) throw new Error('OUTPUT_OUTSIDE_REVIEW');
const sha = (bytes: Buffer) => 'sha256:' + createHash('sha256').update(bytes).digest('hex');
const bytes = await readFile(input);
const tuples = OntologyLinkedTupleV1Schema.array().parse(JSON.parse(bytes.toString('utf8')));
const packetBytes = await readFile(resolve(root, '.tmp/atlas/workboard-multiroot/packets/packets.json'));
const packets = JSON.parse(packetBytes.toString('utf8')) as Array<Record<string, any>>;
const packetIndex = new Map<string, Record<string, any>>();
for (const packet of packets) {
  const { packetChecksum, ...body } = packet;
  if (sha(Buffer.from(JSON.stringify(body))) !== packetChecksum || packetIndex.has(packet.packetKey))
    throw new Error('PACKET_CHECKSUM_OR_IDENTITY_INVALID');
  packetIndex.set(packet.packetKey, packet);
}
const ontologyFiles = [
  '.okf/ontologies/atlas-codebase-semantic-terms-v1.obo',
  '.okf/ontologies/atlas-domain-and-language-terms-v1.obo',
  '.okf/ontologies/atlas-domain-taxonomy-v1.obo',
];
const ontologyHashes: Record<string, string> = {};
const conceptIds = new Set<string>();
for (const file of ontologyFiles) {
  const content = await readFile(resolve(root, file));
  ontologyHashes[file] = sha(content);
  for (const match of content.toString('utf8').matchAll(/^id:\s*(\S+)\s*$/gm)) conceptIds.add(match[1]);
}
const ontologyRevision = sha(Buffer.from(JSON.stringify(ontologyHashes)));
const authority = await resolveTrustedWorkspaceAuthorityV1();
const sources = new Map<string, Buffer>();
const counts = { total: tuples.length, sourceVerified: 0, packetBound: 0, ontologyVerified: 0, workspaceBound: 0, eligibleForAceHint: 0 };
const rejected: Record<string, number> = {};
for (const tuple of tuples) {
  let source = sources.get(tuple.sourceRef);
  if (!source) {
    const path = resolve(root, tuple.sourceRef);
    if (relative(root, path).startsWith('..')) throw new Error('SOURCE_OUTSIDE_ROOT');
    source = await readFile(path);
    sources.set(tuple.sourceRef, source);
  }
  const span = tuple.evidenceSpan;
  if (!span || span.sourceRef !== tuple.sourceRef || sha(source) !== tuple.provenance.sourceRevision ||
      span.end > source.length || !source.subarray(span.start, span.end).equals(Buffer.from(tuple.surfaceText))) {
    rejected.SOURCE_MISMATCH = (rejected.SOURCE_MISMATCH ?? 0) + 1;
    continue;
  }
  counts.sourceVerified++;
  const packet = packetIndex.get(tuple.packetKey ?? '');
  if (!packet || packet.sourceRef !== tuple.sourceRef || packet.sourceFileSha256 !== tuple.provenance.sourceRevision ||
      packet.packetChecksum !== tuple.provenance.inputDigest ||
      !packet.topOpenTasks?.some((task: { blockHash: string }) => task.blockHash === tuple.provenance.taskRevision)) {
    rejected.PACKET_MISMATCH = (rejected.PACKET_MISMATCH ?? 0) + 1;
    continue;
  }
  counts.packetBound++;
  if (tuple.provenance.ontologyRevision !== ontologyRevision || !tuple.conceptIds.length ||
      tuple.conceptIds.some(id => !conceptIds.has(id))) {
    rejected.ONTOLOGY_MISMATCH = (rejected.ONTOLOGY_MISMATCH ?? 0) + 1;
    continue;
  }
  counts.ontologyVerified++;
  if (authority.status !== 'TRUSTED' || tuple.provenance.workspaceRevision !== authority.workspaceRevision) {
    rejected.WORKSPACE_UNBOUND = (rejected.WORKSPACE_UNBOUND ?? 0) + 1;
    continue;
  }
  counts.workspaceBound++;
  // A trusted workspace alone cannot establish packet admission or ontology membership.
  rejected.PACKET_AND_ONTOLOGY_ADMISSION_REQUIRED = (rejected.PACKET_AND_ONTOLOGY_ADMISSION_REQUIRED ?? 0) + 1;
}
const report = { schema: 'atlas.openspec-ontology-ace-handoff-proof.v1', inputChecksum: sha(bytes), ontologyRevision, authority,
  counts, rejected, canonicalAuthority: false, writesPerformed: false };
await mkdir(resolve(root, '.tmp/review'), { recursive: true });
await writeFile(output, JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(report));
