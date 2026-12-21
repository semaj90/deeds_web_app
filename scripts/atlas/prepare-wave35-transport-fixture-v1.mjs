import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
const raw = readFileSync('.tmp/review/wave35-eg2-query-diagnostic-v1.json');
const report = JSON.parse(raw);
const p = report.projection;
const manifest = JSON.parse(readFileSync('.tmp/review/lineage-query-replay-v10.json','utf8')).corpusManifest;
const sha = v => createHash('sha256').update(v).digest('hex');
if (p.identities.length !== 64 || p.availability.length !== 64 || p.values.length !== 64) throw Error('COHORT_SHAPE');
const rows = p.identities.map((r, ordinal) => ({
  ordinal, ...r, sourceRef:manifest[ordinal].sourceRef, contentSha256: report.observations[ordinal].contentSha256,
  representationId: report.documentRepresentationId,
  // The canonical representation revision is absent; do not invent one.
  representationRevision: null,
  diagnosticDescriptorChecksum: sha(JSON.stringify(report.documentModelRevisions)),
  mask: p.availability[ordinal].reduce((m,b,i)=>m | (Number(b)<<i),0),
  values: p.values[ordinal],
}));
mkdirSync('.tmp/atlas/wave35-arpc-v1', {recursive:true});
writeFileSync('.tmp/atlas/wave35-arpc-v1/input.json',JSON.stringify(rows));
console.log('Prepared',rows.length,'diagnostic rows');
