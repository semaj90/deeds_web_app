import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { OntologyLinkedTupleV1Schema, buildOntologyLinkedTupleId } from '../../sveltekit-frontend/src/lib/server/atlas/contracts/ontology-linked-tuple-v1.js';

const base = '.tmp/review';
const sha = (b: string | Buffer) => createHash('sha256').update(b).digest('hex');
const corpus = JSON.parse(readFileSync(base + '/oak-mcp-corpus-v1.json','utf8'));
const obo = readFileSync('.okf/ontologies/atlas-domain-and-language-terms-v1.obo','utf8');
const revision = 'sha256:' + sha(obo);
const concepts = ['ATLASDOM:api','ATLASDOM:graph'];
for (const id of concepts) if (!obo.split(/\r?\n/).includes('id: ' + id)) throw Error('CONCEPT_MISSING');
const page = corpus.pages.find((p: any) => p.url.endsWith('/introduction.html'));
const rules = [
  {text:'Ontology Access Toolkit (OAK) is a Python library', concept:concepts[0], predicate:'DESCRIBES_API'},
  {text:'Graph Traversal', concept:concepts[1], predicate:'DESCRIBES_CAPABILITY'},
  {text:'adapter.basic_search("T cell")', concept:concepts[0], predicate:'EXEMPLIFIES_API'},
  {text:'adapter.outgoing_relationship_map(curie)', concept:concepts[1], predicate:'EXEMPLIFIES_CAPABILITY'}
];
const proposals = rules.map(rule => {
  const index = page.markdown.indexOf(rule.text);
  if (index < 0) throw Error('EVIDENCE_MISSING:' + rule.text);
  const start = Buffer.byteLength(page.markdown.slice(0,index)), end = start + Buffer.byteLength(rule.text);
  const chunk = corpus.chunks.find((c:any) => c.sourceUrl === page.url && c.startByte <= start && c.endByte >= end);
  if (!chunk) throw Error('CHUNK_BINDING');
  const tuple = OntologyLinkedTupleV1Schema.parse({
    tupleId:buildOntologyLinkedTupleId([page.url,page.revision,String(start),String(end),rule.concept,rule.predicate,revision]),
    schemaVersion:'ontology-linked-tuple.v1', sourceRef:page.url, surfaceText:rule.text,
    label:rule.predicate,labelKind:'ontology',labelSource:'regex',ontologyIds:[rule.concept],conceptIds:[rule.concept],
    participants:[{entityId:page.url,entityKind:'source_ref',role:'source'},
      {entityId:rule.concept,entityKind:'concept',role:'context'}],
    evidenceRefs:['sha256:' + chunk.contentSha256], evidenceSpan:{sourceRef:page.url,start,end},
    confidence:0, evidenceState:'GATED',lifecycle:'OBSERVED',
    provenance:{sourceTables:[],labelerVersion:null,taggerVersion:null,ontologyVersion:revision,
      nlpVersion:'literal-rule-v1',sourceRevision:page.revision,workspaceRevision:null,
      evidenceSpanChecksum:'sha256:' + sha(rule.text),ontologyRevision:revision,
      producerId:'oak-mcp-literal-proposal',producerRevision:'v1'}
  });
  return {tuple,predicateProposal:rule.predicate,reviewRequired:true};
});
writeFileSync(base + '/oak-mcp-tuples-v1.json',JSON.stringify({schema:'atlas.oak-mcp-tuples.v1',
  proposals,canonicalAuthority:false,productionAdmission:false},null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({gated:proposals.length}));
