import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const dir = '.tmp/atlas/wave35-openspec-triage-repair-v2';
const sha = b => createHash('sha256').update(b).digest('hex');
const structure = JSON.parse(readFileSync(dir + '/structural-evidence.json', 'utf8'));
for (const s of structure.observations) {
  const bytes = readFileSync(s.path);
  if ('sha256:' + sha(bytes) !== s.sourceRevision || sha(bytes.subarray(s.byteStart, s.byteEnd)) !== s.spanSha256)
    throw Error('STRUCTURAL_READBACK_MISMATCH');
}
const docs = JSON.parse(readFileSync(dir + '/node-doc-evidence.json', 'utf8'));
for (const source of docs.sources) {
  const url = `https://nodejs.org/download/release/${docs.nodeVersion}/docs/api/${source.module}.json`;
  if (source.url !== url) throw Error('DOC_SCOPE');
  const response = await fetch(url, { signal: AbortSignal.timeout(15000), redirect: 'error' });
  if (!response.ok) throw Error('DOC_HTTP');
  const bytes = Buffer.from(await response.arrayBuffer());
  if (sha(bytes) !== source.sourceSha256) throw Error('DOC_SOURCE_DRIFT');
  const text = bytes.toString();
  for (const o of source.observations) {
    if (sha(o.description) !== o.descriptionSha256 && o.description.length < 1500) throw Error('DOC_SPAN_DIGEST');
    if (!text.includes(JSON.stringify(o.description).slice(1, -1))) throw Error('DOC_SPAN_MISSING');
  }
}
const receipt = { schema: 'atlas.wave35.triage-source-readback.v1', structuralSpans: structure.observations.length,
  officialDocuments: docs.sources.length, sourceBound: true, canonicalSymbolBindings: 0, graphAdmission: false };
writeFileSync(dir + '/source-readback.json', JSON.stringify(receipt, null, 2) + '\n');
console.log(JSON.stringify(receipt));
