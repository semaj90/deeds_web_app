import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { parse } from 'yaml';
import { evaluateFrozenSymbolRegistryV1 } from './lib/frozen-symbol-registry-diagnostic-v1.mjs';

const root = path.resolve(process.argv[2] ?? '');
if (!process.argv[2]) throw new Error('USAGE: node evaluate-frozen-symbol-registry-v1.mjs <release>');
const sha = (b) => createHash('sha256').update(b).digest('hex');
const manifestBytes = await readFile(path.join(root, 'manifest.json'));
if (sha(manifestBytes) !== (await readFile(path.join(root, 'manifest.sha256'), 'utf8')).trim().split(/\s+/)[0])
  throw new Error('RELEASE_MANIFEST_CHECKSUM_MISMATCH');
const manifest = JSON.parse(manifestBytes);
if (manifest.schema !== 'atlas.frozen-evaluation-corpus-release.v1' || manifest.authority?.productionAdmission !== false)
  throw new Error('RELEASE_AUTHORITY_INVALID');
const readRows = async (name) => {
  const bytes = await readFile(path.join(root, name));
  if (sha(bytes) !== manifest.artifacts?.[name]?.sha256 || bytes.length !== manifest.artifacts?.[name]?.bytes)
    throw new Error('RELEASE_ARTIFACT_CHECKSUM_MISMATCH:' + name);
  return bytes.toString('utf8').split(/\r?\n/).filter(Boolean).map(JSON.parse);
};
const taxonomyBytes = await readFile('.okf/domains/atlas-domain-taxonomy.yaml');
const taxonomy = parse(taxonomyBytes.toString('utf8'));
const result = evaluateFrozenSymbolRegistryV1({
  candidates: await readRows('candidates.jsonl'), relations: await readRows('relations.jsonl'),
  queries: await readRows('queries.jsonl'), workspaceRevision: manifest.workspaceRevision,
  taxonomy: { version: taxonomy.version, domains: taxonomy.groups.map((g) => ({
    id: g.group_id, label: g.label, parentId: g.parent_group_id, description: g.description,
  })) },
});
console.log(JSON.stringify({ ...result, manifestSha256: sha(manifestBytes), taxonomySha256: sha(taxonomyBytes) }, null, 2));
