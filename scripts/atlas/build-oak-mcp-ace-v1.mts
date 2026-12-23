import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { buildAceContextPacketV1 } from '../../sveltekit-frontend/src/lib/server/atlas/agentic/hermes-adaptive-pipeline-v1.js';
import { OntologyLinkedTupleV1Schema } from '../../sveltekit-frontend/src/lib/server/atlas/contracts/ontology-linked-tuple-v1.js';

const base = '.tmp/review';
const sha = (v: string | Buffer) => createHash('sha256').update(v).digest('hex');
const read = (p: string) => JSON.parse(readFileSync(base + '/' + p,'utf8'));
const corpusBytes = readFileSync(base + '/oak-mcp-corpus-v1.json');
const corpus = JSON.parse(corpusBytes.toString());
const ranking = read('oak-mcp-eg2-ranking-v1.json');
const proposals = read('oak-mcp-tuples-v1.json');
if (ranking.corpusSha256 !== sha(corpusBytes)) throw Error('RANK_BINDING');
const pages = new Map<string,any>(corpus.pages.map((p:any) => [p.url,p]));
for (const p of proposals.proposals) {
  const t = OntologyLinkedTupleV1Schema.parse(p.tuple), page = pages.get(t.sourceRef);
  if (!page || !t.evidenceSpan || page.revision !== t.provenance.sourceRevision ||
      Buffer.from(page.markdown).subarray(t.evidenceSpan.start,t.evidenceSpan.end).toString() !== t.surfaceText ||
      'sha256:' + sha(t.surfaceText) !== t.provenance.evidenceSpanChecksum || t.evidenceState !== 'GATED')
    throw Error('TUPLE_BINDING');
}
const selected = ranking.top.slice(0,3).map((h:any) => {
  const c = corpus.chunks[h.ordinal], page = pages.get(c.sourceUrl);
  if (!page || c.chunkId !== h.chunkId || sha(c.text) !== h.contentSha256 ||
      !Buffer.from(page.markdown).subarray(c.startByte,c.endByte).equals(Buffer.from(c.text))) throw Error('CHUNK_BINDING');
  return {chunkId:c.chunkId,sourceRef:c.sourceUrl,sourceRevision:c.sourceRevision,
    startByte:c.startByte,endByte:c.endByte,sha256:c.contentSha256,text:c.text,score:h.score};
});
const payload = {query:ranking.query,evidence:selected,tupleProposals:proposals.proposals,
  authority:'PROPOSAL_ONLY',workspaceRevision:null,reviewRequired:true};
const packet = buildAceContextPacketV1({runId:'oak-mcp-'+sha(corpusBytes).slice(0,16),
  sourceRef:selected[0].sourceRef,conceptId:'ATLASDOM:api',confidenceScore:0,rawEvidence:JSON.stringify(payload)});
writeFileSync(base + '/oak-mcp-ace-packet-v1.json',JSON.stringify(packet,null,2)+'\n',{flag:'wx'});
writeFileSync(base + '/oak-mcp-ace-evidence-v1.json',JSON.stringify(payload,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({packetChecksum:packet.packetChecksum,evidence:selected.length,tuples:proposals.proposals.length}));
