import { readFileSync } from 'node:fs';
import { resolve, relative } from 'node:path';
import { OntologyLinkedTupleV1Schema } from '../../sveltekit-frontend/src/lib/server/atlas/contracts/ontology-linked-tuple-v1.js';

const root = resolve('.tmp/atlas');
const directory = resolve(process.argv[2] ?? '');
const rel = relative(root, directory);
if (!rel || rel.startsWith('..') || rel.includes(':')) throw new Error('REVIEW_DIRECTORY_REQUIRED');
const rows = readFileSync(resolve(directory, 'ontology_linked_tuples.ndjson'), 'utf8')
  .split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
for (const row of rows) OntologyLinkedTupleV1Schema.parse(row);
console.log(JSON.stringify({ validated: rows.length, canonicalAuthority: false, writesPerformed: false }));
