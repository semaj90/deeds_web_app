import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { OntologyLinkedTupleV1Schema, buildOntologyLinkedTupleId } from '../../sveltekit-frontend/src/lib/server/atlas/contracts/ontology-linked-tuple-v1.js';

const base = '.tmp/review/wave48-oak-capture-index-v3';
const sha = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');
const read = (name: string) => readFileSync(base + '/' + name);
const receipt = JSON.parse(read('receipt.json').toString());
const payload = (name: string): any[] => {
  const raw = read(name);
  if (sha(raw) !== receipt.payloadSha256[name]) throw Error('PAYLOAD_DIGEST');
  return raw.toString().trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
};
const pages = new Map(payload('pages.ndjson').map(p => [p.url, p]));
const chunks = new Map(payload('chunks.ndjson').map(c => [c.chunkId, c]));
const symbols = payload('symbols.ndjson');
const obo = readFileSync('.okf/ontologies/atlas-domain-and-language-terms-v1.obo');
const revision = 'sha256:' + sha(obo);
if (!obo.toString().split(/\r?\n/).includes('id: ATLASDOM:api')) throw Error('CONCEPT_MISSING');
const names = new Set(['get_adapter', 'basic_search', 'outgoing_relationship_map']);
const proposals = symbols.filter(s => names.has(s.name) && s.sourceUrl.endsWith('/introduction.html')).map(s => {
  const c = chunks.get(s.chunkId), p = pages.get(s.sourceUrl);
  const a = s.pageStartByte, b = s.pageEndByte;
  const bytes = Buffer.from(c.text).subarray(a - c.startByte, b - c.startByte);
  if (!p || p.sourceRevision !== s.sourceRevision || c.sourceUrl !== s.sourceUrl ||
      a < c.startByte || b > c.endByte || sha(bytes) !== s.spanSha256 || bytes.toString() !== s.name) throw Error('SPAN_BINDING');
  const tuple = OntologyLinkedTupleV1Schema.parse({
    tupleId: buildOntologyLinkedTupleId([s.sourceUrl,s.sourceRevision,String(a),String(b),'ATLASDOM:api','EXEMPLIFIES_API',revision]),
    schemaVersion:'ontology-linked-tuple.v1', sourceRef:s.sourceUrl, surfaceText:s.name,
    label:'EXEMPLIFIES_API',labelKind:'ontology',labelSource:'regex',ontologyIds:['ATLASDOM:api'],conceptIds:['ATLASDOM:api'],
    participants:[{entityId:s.sourceUrl,entityKind:'source_ref',role:'source'},
      {entityId:'ATLASDOM:api',entityKind:'concept',role:'context'}],
    evidenceRefs:['sha256:' + c.contentSha256], evidenceSpan:{sourceRef:s.sourceUrl,start:a,end:b},
    confidence:0,evidenceState:'GATED',lifecycle:'OBSERVED',
    provenance:{sourceTables:[],labelerVersion:null,taggerVersion:null,ontologyVersion:revision,
      nlpVersion:'tree-sitter-python-doctest-v1',sourceRevision:s.sourceRevision,workspaceRevision:null,
      evidenceSpanChecksum:'sha256:' + s.spanSha256,ontologyRevision:revision,
      producerId:'wave48-oak-doc-call-reference',producerRevision:'v1'}
  });
  return {tuple,chunkId:c.chunkId,reviewRequired:true};
});
if (new Set(proposals.map(p=>p.tuple.tupleId)).size !== proposals.length || proposals.length !== 3) throw Error('PROPOSAL_COUNT');
const result = {schema:'atlas.wave48.oak-index-tuples.v1',indexReceiptSha256:sha(read('receipt.json')),
  proposals,canonicalAuthority:false,productionAdmission:false,trainingEligible:false};
writeFileSync(base + '/tuple-proposals-v1.json',JSON.stringify(result,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({proposals:proposals.length}));
