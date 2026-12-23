// Run with the repository's tsx and dependencies. No DB access.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const [rootArg, exampleArg] = process.argv.slice(2);
if (!rootArg || !exampleArg) throw new Error('Usage: tsx validate-svelte5-ace-example.mts REPO_ROOT EXAMPLE_JSON');
const root = resolve(rootArg);
const load = (p: string) => import(pathToFileURL(resolve(root, p)).href);
const { OntologyLinkedTupleV1Schema } = await load('sveltekit-frontend/src/lib/server/atlas/contracts/ontology-linked-tuple-v1.ts');
const { verifyAcePacketV3 } = await load('packages/parent-atlas/src/core/ace-packet-v3.ts');
const { domainClassificationV1Schema } = await load('packages/parent-atlas/src/core/domain-classification-v1.ts');
const data = JSON.parse(readFileSync(resolve(exampleArg), 'utf8'));
for (const tuple of data.tuples) OntologyLinkedTupleV1Schema.parse(tuple);
verifyAcePacketV3(data.packet);
domainClassificationV1Schema.parse(data.packet.classification.data);
if (data.canonicalAuthority !== false || data.productionAdmission !== false) throw new Error('PREVIEW_BOUNDARY');
console.log(JSON.stringify({status:'SCHEMA_VALID', tuples:data.tuples.length, canonicalAuthority:false}));
