import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const sha = b => createHash('sha256').update(b).digest('hex');
const version = process.version;
if (!/^v22\.\d+\.\d+$/.test(version)) throw Error('NODE_VERSION_UNQUALIFIED');
const sources = [];
for (const [module, needles] of [['test', ['test', 'after']], ['assert', ['deepStrictEqual', 'throws']]]) {
  const url = `https://nodejs.org/download/release/${version}/docs/api/${module}.json`;
  const response = await fetch(url, { signal: AbortSignal.timeout(15000), redirect: 'error' });
  if (!response.ok) throw Error('DOC_HTTP_' + response.status);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length > 2_000_000) throw Error('DOC_SIZE');
  const json = JSON.parse(bytes.toString());
  const observations = [];
  function visit(value, path = []) {
    if (!value || typeof value !== 'object') return;
    if (typeof value.name === 'string') path = [...path, value.name];
    if (needles.includes(value.name) && typeof value.desc === 'string') {
      const span = Buffer.from(value.desc);
      observations.push({ symbol: path.join('.'), descriptionSha256: sha(span), description: value.desc.slice(0, 1500),
        sourceUrl: url, qualification: 'VERSIONED_OFFICIAL_DOC_PROPOSAL' });
    }
    for (const [key, child] of Object.entries(value)) if (key !== 'desc') {
      if (Array.isArray(child)) child.forEach(item => visit(item, path));
      else if (child && typeof child === 'object') visit(child, path);
    }
  }
  visit(json);
  if (!observations.length) throw Error('NO_DOC_SYMBOLS:' + module);
  sources.push({ module, url, sourceSha256: sha(bytes), observations: observations.slice(0, 12) });
}
const receipt = { schema: 'atlas.wave35.node-test-doc-evidence.v1', nodeVersion: version,
  taskKey: 'parent-atlas-openspec-task-triage-pipeline:41', sources,
  relation: 'DOCUMENTS_API', implementationBinding: null, canonicalAuthority: false, productionAdmission: false };
writeFileSync('.tmp/atlas/wave35-openspec-triage-repair-v2/node-doc-evidence.json', JSON.stringify(receipt, null, 2) + '\n');
console.log(JSON.stringify(sources.map(s => ({ module: s.module, observations: s.observations.length, sha256: s.sourceSha256 }))));
