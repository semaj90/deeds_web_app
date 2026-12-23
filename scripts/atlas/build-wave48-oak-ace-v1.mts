import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { buildAceContextPacketV1, sanitizeContentViaNesLut } from '../../sveltekit-frontend/src/lib/server/atlas/agentic/hermes-adaptive-pipeline-v1.js';
import { OntologyLinkedTupleV1Schema } from '../../sveltekit-frontend/src/lib/server/atlas/contracts/ontology-linked-tuple-v1.js';

const base = '.tmp/review/wave48-oak-capture-index-v3';
const read = (name: string) => readFileSync(base + '/' + name);
const sha = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');
const receipt = JSON.parse(read('receipt.json').toString());
const ranking = JSON.parse(read('eg2-evaluation-v1.json').toString());
const tuples = JSON.parse(read('tuple-proposals-v1.json').toString());
if (ranking.indexReceiptSha256 !== sha(read('receipt.json')) || tuples.indexReceiptSha256 !== sha(read('receipt.json')))
  throw Error('INDEX_BINDING');
const raw = read('chunks.ndjson');
if (sha(raw) !== receipt.payloadSha256['chunks.ndjson']) throw Error('CHUNK_PAYLOAD');
const chunks = new Map(raw.toString().trim().split('\n').map(line => { const c = JSON.parse(line); return [c.chunkId, c]; }));
const evidence = ranking.results[1].top.rrf.slice(0, 3).map((hit: any) => {
  const c = chunks.get(hit.chunkId);
  if (!c || sha(c.text) !== c.contentSha256 || c.sourceUrl !== hit.sourceUrl) throw Error('EVIDENCE_BINDING');
  return { chunkId:c.chunkId, sourceRef:c.sourceUrl, sourceRevision:c.sourceRevision,
    startByte:c.startByte, endByte:c.endByte, sha256:c.contentSha256, text:c.text, rrfScore:hit.score };
});
const proposedTuples = tuples.proposals.map((p: any) => {
  const t = OntologyLinkedTupleV1Schema.parse(p.tuple), c = chunks.get(p.chunkId);
  if (!c || t.sourceRef !== c.sourceUrl || t.provenance.sourceRevision !== c.sourceRevision ||
      !t.evidenceSpan || t.evidenceState !== 'GATED') throw Error('TUPLE_BINDING');
  const span = Buffer.from(c.text).subarray(t.evidenceSpan.start - c.startByte,t.evidenceSpan.end - c.startByte);
  if (span.toString() !== t.surfaceText || 'sha256:' + sha(span) !== t.provenance.evidenceSpanChecksum) throw Error('TUPLE_SPAN');
  return { tupleId:t.tupleId, conceptIds:t.conceptIds, predicate:t.label, sourceRef:t.sourceRef,
    sourceRevision:t.provenance.sourceRevision, span:t.evidenceSpan, state:'GATED' };
});
const payload = { query:ranking.results[1].query, evidence, proposedTuples, productVersion:null,
  indexReceiptSha256:sha(read('receipt.json')), authority:'PROPOSAL_ONLY', reviewRequired:true };
const packet = buildAceContextPacketV1({ runId:'wave48-oak-' + sha(JSON.stringify(payload)).slice(0,16),
  sourceRef:evidence[0].sourceRef, conceptId:'ATLASDOM:api', confidenceScore:0, rawEvidence:JSON.stringify(payload) });
if (packet.contextBlob !== sanitizeContentViaNesLut(JSON.stringify(payload)).sanitized) throw Error('SANITIZED_CONTEXT_BINDING');
writeFileSync(base + '/ace-evidence-v1.json',JSON.stringify(payload,null,2)+'\n',{flag:'wx'});
writeFileSync(base + '/ace-packet-v1.json',JSON.stringify(packet,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({evidence:evidence.length,proposedTuples:proposedTuples.length,checksum:packet.packetChecksum}));
