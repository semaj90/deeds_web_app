import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { buildAceContextPacketV1 } from '../../sveltekit-frontend/src/lib/server/atlas/agentic/hermes-adaptive-pipeline-v1.js';
const base = '.tmp/review';
const read = (n:string) => JSON.parse(readFileSync(base + '/' + n,'utf8'));
const sha = (s:string) => createHash('sha256').update(s).digest('hex');
const corpus = read('oak-mcp-corpus-v1.json'), evidence = read('oak-mcp-ace-evidence-v1.json');
const pages = new Map<string,any>(corpus.pages.map((p:any)=>[p.url,p]));
const compact = evidence.evidence.map((e:any) => {
  // Preserve complete UTF-8 code points and derive offsets from the captured page.
  const text = Array.from(e.text).slice(0,600).join('');
  const page = pages.get(e.sourceRef), bytes = Buffer.from(page.markdown);
  const endByte = e.startByte + Buffer.byteLength(text);
  if (!bytes.subarray(e.startByte,endByte).equals(Buffer.from(text))) throw Error('SPAN_BINDING');
  return {...e,text,endByte,sha256:sha(text)};
});
const payload = {...evidence,evidence:compact,tupleProposals:evidence.tupleProposals.map((p:any)=>({
  tupleId:p.tuple.tupleId,conceptIds:p.tuple.conceptIds,predicateProposal:p.predicateProposal,
  sourceRef:p.tuple.sourceRef,evidenceSpan:p.tuple.evidenceSpan,sourceRevision:p.tuple.provenance.sourceRevision,
  evidenceState:'GATED'}))};
const packet = buildAceContextPacketV1({runId:'oak-mcp-compact-'+sha(JSON.stringify(payload)).slice(0,16),
  sourceRef:compact[0].sourceRef,conceptId:'ATLASDOM:api',confidenceScore:0,rawEvidence:JSON.stringify(payload)});
writeFileSync(base+'/oak-mcp-ace-packet-v2.json',JSON.stringify(packet,null,2)+'\n',{flag:'wx'});
writeFileSync(base+'/oak-mcp-ace-evidence-v2.json',JSON.stringify(payload,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({checksum:packet.packetChecksum,excerpts:compact.length}));
