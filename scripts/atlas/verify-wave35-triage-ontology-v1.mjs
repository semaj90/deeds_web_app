import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
const sha = b => 'sha256:' + createHash('sha256').update(b).digest('hex');
const path = '.tmp/review/wave35-triage-ontology-proposal-v1.json';
const raw = readFileSync(path), p = JSON.parse(raw);
const source = readFileSync(p.ontology.sourceRef);
const task = readFileSync(p.taskSource);
const board = readFileSync('.tmp/review/wave35-current-program-v2.json');
const row = JSON.parse(board).tasks.find(t => t.taskKey === p.taskKey);
const span = source.subarray(p.ontology.byteStart, p.ontology.byteEnd).toString('utf8');
if (sha(source) !== p.ontology.revision || sha(Buffer.from(span)) !== p.ontology.spanSha256 ||
    !span.split(/\r?\n/).includes('id: ' + p.ontology.id) || !span.split(/\r?\n/).includes('name: ' + p.ontology.name) ||
    sha(task) !== p.taskSourceSha256 || sha(board) !== p.boardSha256 || !row ||
    row.taskIdentity.taskRevision !== p.taskRevision || row.state !== 'OPEN' || p.reviewed || p.graphAdmitted)
  throw Error('ONTOLOGY_READBACK_MISMATCH');
const report = { schema: 'atlas.wave35.triage-ontology-readback.v1', proposalSha256: sha(raw),
  taskKey: p.taskKey, term: p.ontology.id, sourceSpanVerified: true, taskIdentityVerified: true,
  mappingReviewed: false, graphAdmitted: false, canonicalAuthority: false, writesPerformed: false };
writeFileSync('.tmp/review/wave35-triage-ontology-readback-v1.json', JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(report));
