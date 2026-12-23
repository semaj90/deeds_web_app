import { readFileSync, writeFileSync, realpathSync } from 'node:fs';
import { resolve, relative, isAbsolute } from 'node:path';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { fuseSearchRuntimeCandidates } from '../../sveltekit-frontend/src/lib/server/retrieval/search-runtime.js';
import { buildBm25CorpusReferenceV1, scoreBm25QueriesV1 } from './sparse/lib/bm25-corpus-reference-v1.mjs';

const sha = b => createHash('sha256').update(b).digest('hex');
const read = p => readFileSync('.tmp/review/' + p);
const cohort = JSON.parse(read('lineage-query-replay-v10.json').toString().replace(/^\uFEFF/, ''));
const queries = JSON.parse(read('wave35-task-evaluation-proposals-v1.json')).queries;
const tournamentBytes = read('wave35-same-model-tournament-v2.json');
const tournament = JSON.parse(tournamentBytes);
const docBytes = read('wave35-eg2-projection-input-v1.json');
const input = JSON.parse(docBytes).rows;
assert.equal(tournament.documentInputSha256, sha(docBytes));
assert.equal(tournament.queriesSha256, sha(read('wave35-task-evaluation-proposals-v1.json')));
assert.equal(tournament.cohortSha256, sha(read('lineage-query-replay-v10.json')));
const members = new Map(cohort.corpusManifest.map(r => [r.canonicalId, r]));
const docs = input.map(d => {
  const m = members.get(d.canonicalId);
  assert.ok(m && m.sourceRevision === d.sourceRevision && sha(d.text) === m.contentSha256);
  const path=realpathSync(resolve(m.sourceRef)), rel=relative(realpathSync('.'),path);
  assert.ok(!rel.startsWith('..') && !isAbsolute(rel));
  const sourceBytes=readFileSync(path);
  assert.equal('sha256:'+sha(sourceBytes),m.sourceRevision);
  return {...m, candidateId:m.canonicalId, sourceBytes, text:d.text};
});
assert.equal(new Set(docs.map(d=>d.candidateId)).size,64);
const byId = new Map(docs.map(d=>[d.candidateId,d]));
const index = buildBm25CorpusReferenceV1(docs);
const lexical = scoreBm25QueriesV1(index, queries.map(q=>q.query), {topK:10});
const results = queries.map((q,i) => {
  const dense = tournament.results[i];
  assert.equal(dense.taskKey,q.taskKey);
  assert.equal(dense.querySha256,sha(q.query));
  function candidate(id,score,scoreSource,executor) {
    const d=byId.get(id); assert.ok(d);
    // These keys exist only inside this diagnostic; no packet admission is asserted.
    return {id,packetKey:'diagnostic:'+id,canonicalChunkId:id,sourceRef:d.sourceRef,
      sourceRevision:d.sourceRevision,workspaceRevision:d.workspaceRevision,summary:'',content:'',
      score,scoreSource,retrievalExecutor:executor,identityStatus:'canonical'};
  }
  const semantic=dense.top10[0].map(h=>candidate(h.id,h.score,'qdrant_768','diagnostic-dense'));
  const sparse=lexical[i].scores.filter(h=>h.score>0).map(h=>candidate(h.candidateId,h.score,'postgres_bm25','cpu-bm25-reference'));
  const fused=fuseSearchRuntimeCandidates([...semantic,...sparse]);
  const duplicate=fuseSearchRuntimeCandidates([...semantic,...sparse,...semantic]);
  const scores = list => list.map(x=>[x.id,x.fusionScore]);
  // Duplicate executor hits must not cast an additional lane vote.
  assert.deepEqual(scores(duplicate),scores(fused));
  assert.ok(fused.every(x=>new Set(x.laneEvidence.map(e=>e.lane)).size===x.laneEvidence.length));
  return {taskKey:q.taskKey,querySha256:sha(q.query),dense:semantic.map(x=>[x.id,x.score]),
    lexical:sparse.map(x=>[x.id,x.score]),fused:fused.map(x=>({id:x.id,score:x.fusionScore,
      lanes:x.laneEvidence.map(e=>({lane:e.lane,rank:e.bestRank}))}))};
});
const report={schema:'atlas.wave35.hybrid-fusion-diagnostic.v1',tournamentSha256:sha(tournamentBytes),
  ordinalChecksum:cohort.ordinalChecksum,lexicalIndexRevision:index.weightingRevision,
  queries:results.length,documents:docs.length,results,deployedParadeDb:false,
  relevanceMetrics:null,canonicalAuthority:false,productionAdmission:false};
writeFileSync('.tmp/review/wave35-hybrid-fusion-diagnostic-v1.json',JSON.stringify(report)+'\n',{flag:'wx'});
console.log(JSON.stringify({queries:results.length,documents:docs.length,duplicateLaneInvariant:true}));
