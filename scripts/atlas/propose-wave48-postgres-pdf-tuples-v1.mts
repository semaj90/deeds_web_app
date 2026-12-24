import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { OntologyLinkedTupleV1Schema, buildOntologyLinkedTupleId } from '../../sveltekit-frontend/src/lib/server/atlas/contracts/ontology-linked-tuple-v1.js';
const base = '.tmp/review/wave48-postgresql-local-index-v1';
const sha = (b: string | Buffer) => createHash('sha256').update(b).digest('hex');
const obo = readFileSync('.okf/ontologies/atlas-domain-and-language-terms-v1.obo', 'utf8');
if (!/id: ATLASDOM:database\.postgresql\s+name: PostgreSQL/.test(obo)) throw Error('OBO_CONCEPT_MISSING');
const receipt = JSON.parse(readFileSync(base+'/receipt.json','utf8'));
const raw = readFileSync(base+'/chunks.ndjson');
if (sha(raw) !== receipt.chunkPayloadSha256) throw Error('CORPUS_DIGEST');
const chunks = raw.toString('utf8').trimEnd().split('\n').map(JSON.parse);
const ontologyRevision = 'sha256:'+sha(obo);
const tuples = [];
const seen = new Set<string>();
for (const c of chunks) {
  const match = /\bPostgreSQL\b/.exec(c.text);
  if (!match) continue;
  const start = c.startByte + Buffer.byteLength(c.text.slice(0,match.index));
  const end = start + Buffer.byteLength(match[0]);
  const sourceRef = 'pdf:'+receipt.sourceSha256+':page:'+c.page;
  const spanHash = sha(match[0]);
  const tupleId = buildOntologyLinkedTupleId([sourceRef,String(start),String(end),ontologyRevision,'ATLASDOM:database.postgresql']);
  if (seen.has(tupleId)) continue;
  seen.add(tupleId);
  tuples.push(OntologyLinkedTupleV1Schema.parse({tupleId, schemaVersion:'ontology-linked-tuple.v1',
    sourceRef, surfaceText:match[0], label:'PostgreSQL', labelKind:'ontology', labelSource:'regex',
    ontologyIds:['ATLASDOM:database.postgresql'], conceptIds:['ATLASDOM:database.postgresql'],
    participants:[{entityId:sourceRef,entityKind:'source_ref',role:'source'},
      {entityId:'ATLASDOM:database.postgresql',entityKind:'concept',role:'context'}],
    evidenceRefs:['sha256:'+c.contentSha256], evidenceSpan:{sourceRef,start,end},
    confidence:1, evidenceState:'GATED', lifecycle:'OBSERVED',
    provenance:{sourceTables:[],labelerVersion:null,taggerVersion:null,ontologyVersion:ontologyRevision,
      nlpVersion:'exact-name-match-v1',sourceRevision:'sha256:'+receipt.sourceSha256,
      workspaceRevision:null,evidenceSpanChecksum:'sha256:'+spanHash,ontologyRevision,
      producerId:'wave48-pdf-exact-name',producerRevision:'v1'}}));
  if (tuples.length === 64) break;
}
writeFileSync(base+'/ontology-proposals-v2.json',JSON.stringify({schema:'atlas.wave48.pdf-ontology-proposals.v2',
  sourceSha256:receipt.sourceSha256,ontologyRevision,coordinateSpace:'PDF_PAGE_EXTRACTED_UTF8',
  tuples,canonicalAuthority:false,productionAdmission:false},null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({gatedTuples:tuples.length}));
