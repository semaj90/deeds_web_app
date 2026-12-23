import { createHash } from 'node:crypto';
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
const sha = b => createHash('sha256').update(b).digest('hex');
const base = '.tmp/review/';
const read = n => readFileSync(base + n);
const packetBytes = read('wave48-ranked-ace-proposal-v2.json');
const packet = JSON.parse(packetBytes);
const synthesisBytes = read('wave48-ranked-ace-synthesis-v3.json');
const synthesis = JSON.parse(synthesisBytes);
const corpus = read('wave48-frozen-enriched-v4.ndjson');
const docs = new Map(corpus.toString('utf8').trimEnd().split(/\r?\n/).map(JSON.parse).map(r=>[r.candidateId,r]));
const rankingBytes = read('wave48-frozen-rrf-diagnostic-v1.json');
const ranking = JSON.parse(rankingBytes);
const queries = read('wave48-evaluation-cohorts-v4-queries.ndjson');
const query = queries.toString('utf8').trimEnd().split(/\r?\n/).map(JSON.parse).find(q=>sha(q.query)===packet.querySha256);
if (!query || sha(corpus)!==packet.corpusSha256 || sha(rankingBytes)!==packet.rankingSha256 ||
    synthesis.packetSha256!==sha(packetBytes) || synthesis.finishReason!=='stop' ||
    !Number.isInteger(synthesis.promptTokens) || synthesis.promptTokens<1 || synthesis.promptTokens>4096 ||
    !synthesis.proposal?.recommendation?.trim() || !packet.evidence.some(e=>e.ref===synthesis.proposal.evidenceId))
  throw Error('PACKET_BINDING');
const ranked = ranking.results.find(r=>r.ordinal===query.ordinal).top;
const root = realpathSync('.');
for (const e of packet.evidence) {
  const id = e.ref.replace(/^proposal-evidence:/,'');
  const doc = docs.get(id);
  const file = realpathSync(path.resolve(root,e.sourceRef));
  if (!doc || !file.startsWith(root+path.sep) || doc.ordinal!==e.candidateOrdinal ||
      !ranked.some(r=>r.candidateId===id && r.score===e.rankScore)) throw Error('RANK_IDENTITY');
  const bytes = readFileSync(file), span = bytes.subarray(e.startByte,e.endByte);
  if ('sha256:'+sha(bytes)!==e.sourceRevision || sha(span)!==e.contentSha256 ||
      !span.equals(Buffer.from(e.excerpt)) || doc.sourceRef!==e.sourceRef) throw Error('SOURCE_DRIFT');
}
const report={schema:'atlas.wave48.ranked-ace-independent-readback.v1',packetSha256:sha(packetBytes),
  synthesisSha256:sha(synthesisBytes),sourceSpans:packet.evidence.length,promptTokens:synthesis.promptTokens,
  citationVerified:true,semanticReview:'PENDING',workspaceAdmission:false,executionAuthorized:false,
  canonicalAuthority:false,productionAdmission:false,trainingEligible:false};
writeFileSync(base+'wave48-ranked-ace-readback-v2.json',JSON.stringify(report,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify(report));
