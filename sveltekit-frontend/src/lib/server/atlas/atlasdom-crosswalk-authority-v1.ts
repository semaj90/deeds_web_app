import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { findRepoRoot } from './admission/workspace-admission-panel-v1.js';

const mappingSchema = z.object({
  map: z.record(z.string(), z.string().regex(/^ATLASDOM:[a-z0-9_.-]+$/)),
  proposalOnly: z.array(z.string().min(1))
}).strict();
const digest = (data: string | Buffer) => 'sha256:' + createHash('sha256').update(data).digest('hex');

// Match the Python crosswalk's sorted, compact JSON serialization for these ASCII keys and IDs.
export async function readAtlasdomCrosswalkAuthorityV1(label: string) {
  const root = await findRepoRoot();
  if (!root) throw new Error('CROSSWALK_AUTHORITY_UNAVAILABLE');
  const directory = join(root, '.okf', 'ontologies');
  const [mappingBytes, ontology] = await Promise.all([
    readFile(join(directory, 'domain-atlasdom-crosswalk-v1.json'), 'utf8'),
    readFile(join(directory, 'atlas-domain-and-language-terms-v1.obo'))
  ]);
  const mapping = mappingSchema.parse(JSON.parse(mappingBytes));
  const ordered = Object.fromEntries(Object.entries(mapping.map).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
  const crosswalkRevision = digest(JSON.stringify({ map: ordered, proposalOnly: [...mapping.proposalOnly].sort() }));
  const key = label.trim().toLowerCase();
  const atlasdomId = Object.hasOwn(ordered, key) ? ordered[key] : null;
  const ids = new Set([...ontology.toString('utf8').matchAll(/^id:\s*(ATLASDOM:\S+)\s*$/gm)].map(m => m[1]));
  if (Object.values(ordered).some(id => !ids.has(id))) throw new Error('CROSSWALK_ONTOLOGY_MISMATCH');
  return { crosswalkRevision, ontologyRevision: digest(ontology), atlasdomId };
}
