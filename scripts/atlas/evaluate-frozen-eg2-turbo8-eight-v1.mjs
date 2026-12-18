import { createHash, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';
import { eg2Turbo8Mrl512RecipeRevisionV1 } from './lib/eg2-turbo8-projection-input-contract-v1.mjs';

const { Client } = createRequire(new URL('../../sveltekit-frontend/package.json', import.meta.url))('pg');
const [input, output] = process.argv.slice(2);
if (!input || !output) throw new Error('USAGE: node script frozen-proposals.json new-report.json');
const sha = b => createHash('sha256').update(b).digest('hex');
const bytes = readFileSync(input);
const pinned = '55e0208fc0a8da3c78d99cef177c29041e0a4f277aed71329ecb843337b31bf4';
if (sha(bytes) !== pinned) throw new Error('FROZEN_COHORT_DIGEST_MISMATCH');
const manifest = JSON.parse(bytes);
const collections = [['codebase_chunks_eg2_768_turbo8', 768], ['codebase_chunks_eg2_mrl512_turbo8', 512]];
if (manifest.writesPerformed !== false || manifest.results?.length !== 2) throw new Error('INVALID_MANIFEST');
const groups = collections.map(([name, dimensions]) => {
  const result = manifest.results.find(r => r.collection === name);
  if (!result || result.proposals?.length !== 8 || result.compared !== 8) throw new Error('INVALID_COHORT');
  const ids = result.proposals.map(p => p.chunkId);
  if (new Set(ids).size !== 8 || result.proposals.some(p => p.pointId !== p.chunkId ||
    p.proposedPayload?.projection_revision !== eg2Turbo8Mrl512RecipeRevisionV1())) throw new Error('INVALID_PROPOSAL');
  return { name, dimensions, proposals: result.proposals, ids };
});
if (groups[0].ids.join() !== groups[1].ids.join()) throw new Error('COHORT_ORDER_MISMATCH');
function cosine(a, b) {
  if (a.length !== b.length || !a.length) throw new Error('SHAPE');
  let dot = 0, aa = 0, bb = 0;
  for (let i = 0; i < a.length; i++) {
    if (!Number.isFinite(a[i]) || !Number.isFinite(b[i])) throw new Error('NONFINITE');
    dot += a[i] * b[i]; aa += a[i] ** 2; bb += b[i] ** 2;
  }
  if (!aa || !bb) throw new Error('ZERO_NORM');
  return dot / Math.sqrt(aa * bb);
}
async function qread(collection, endpoint, body) {
  const res = await fetch('http://127.0.0.1:6333/collections/' + collection + '/points/' + endpoint, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    signal: AbortSignal.timeout(30000)
  });
  if (!res.ok) throw new Error('QDRANT_READ_FAILED_' + res.status);
  return (await res.json()).result.points;
}
const percentile = (xs, p) => [...xs].sort((a,b) => a-b)[Math.ceil(p * xs.length)-1];
const db = new Client({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)) });
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await db.query("SET LOCAL statement_timeout='30s'");
  const identity = (await db.query("SELECT current_database() database, current_setting('transaction_read_only') read_only")).rows[0];
  const rows = (await db.query(`SELECT e.source_id::text id, e.model_revision, e.input_sha256,
    e.input_truncated, e.embedding_fp32::text vector, c.source_revision, c.source_ref, c.content_hash
    FROM public.codebase_chunk_eg2_embeddings e JOIN public.codebase_chunk_index c ON c.id=e.source_id
    WHERE e.source_id=ANY($1::uuid[]) AND e.representation_id='semantic_768_eg2_trt_rtx_v1'
      AND e.embedding_fp32 IS NOT NULL`, [groups[0].ids])).rows;
  const byId = new Map(rows.map(r => [r.id, r]));
  if (rows.length !== 8 || byId.size !== 8) throw new Error('CANONICAL_ROWS_NOT_UNIQUE');
  const results = [];
  for (const {name, dimensions, ids, proposals} of groups) {
    const stored = await qread(name, 'scroll', { filter: {must: [{key:'pg_id',match:{any:ids}}]},
      limit: 9, with_payload: true, with_vector: ['content'] });
    if (!Array.isArray(stored) || stored.length !== 8) throw new Error('POINT_COUNT_MISMATCH');
    const points = new Map();
    const vectors = new Map();
    const parity = [];
    for (const point of stored) {
      const id = point.payload?.pg_id, r = byId.get(id), proposal = proposals.find(p => p.chunkId === id);
      const v = point.vector?.content, fp = r && JSON.parse(r.vector);
      if (!r || !proposal || point.id !== proposal.pointId || points.has(id) || r.input_truncated !== false ||
          r.source_revision !== proposal.sourceRevision || point.payload.source_ref !== r.source_ref ||
          point.payload.source_revision !== r.source_revision || point.payload.input_sha256 !== r.input_sha256 ||
          point.payload.model_revision !== r.model_revision || point.payload.content_hash !== r.content_hash ||
          !/^[a-f0-9]{64}$/.test(r.input_sha256 ?? '') || !Array.isArray(fp) || fp.length !== 768 ||
          !Array.isArray(v) || v.length !== dimensions) throw new Error('POINT_LINEAGE_MISMATCH');
      parity.push(cosine(fp.slice(0, dimensions), v));
      points.set(id, point.id);
      vectors.set(id, fp.slice(0, dimensions));
    }
    if (Math.min(...parity) < 0.999) throw new Error('VECTOR_PARITY_FAILED');
    const cases = [];
    for (const id of ids) {
      const query = vectors.get(id);
      const exact = ids.filter(x => x !== id).map(x => ({id:x, score:cosine(query, vectors.get(x))}))
        .sort((a,b) => b.score-a.score || a.id.localeCompare(b.id)).slice(0,5);
      const start = performance.now();
      const hits = await qread(name, 'query', {query, using:'content', limit:5,
        filter:{must:[{has_id:[...points.values()]}],must_not:[{has_id:[points.get(id)]}]},
        with_payload:['pg_id'],with_vector:false});
      const latencyMs = performance.now()-start;
      const actual = hits.map(h => h.payload?.pg_id);
      if (actual.length !== 5 || new Set(actual).size !== 5 || actual.some(x => x === id || !points.has(x)) ||
          hits.some(h => !Number.isFinite(h.score))) throw new Error('INVALID_QUERY_RESULTS');
      const expected = new Set(exact.map(x => x.id));
      const first = actual.indexOf(exact[0].id);
      cases.push({queryId:id, exactTop:exact, actualTop:hits.map(h => ({id:h.payload.pg_id,score:h.score})),
        recallAt5:actual.filter(x => expected.has(x)).length / 5,
        reciprocalRankOfExactNearest:first < 0 ? 0 : 1/(first+1), latencyMs});
    }
    results.push({collection:name, dimensions, vectorCosineMin:Math.min(...parity),
      vectorCosineMean:parity.reduce((a,b)=>a+b,0)/8,
      meanRecallAt5:cases.reduce((a,b)=>a+b.recallAt5,0)/8,
      meanReciprocalRankOfExactNearest:cases.reduce((a,b)=>a+b.reciprocalRankOfExactNearest,0)/8,
      latencyMs:{p50:percentile(cases.map(c=>c.latencyMs),.5),p95:percentile(cases.map(c=>c.latencyMs),.95)}, cases});
  }
  await db.query('ROLLBACK');
  const report = {schema:'atlas.frozen-eg2-eight-ranking.v1', runId:randomUUID(), observedAt:new Date().toISOString(),
    inputSha256:pinned, identity, scope:'EIGHT_STORED_VECTOR_SELF_QUERIES_EXCLUDING_SELF_FILTERED_TO_EIGHT',
    workerInvocations:0, writesPerformed:false, productionAdmission:false, results,
    limitations:['No judged relevance or full-corpus recall proof.', 'HTTP latency includes local transport; eight samples per collection.',
      'PostgreSQL and Qdrant snapshots are not atomic; registry admission remains unproven.']};
  const serialized = JSON.stringify(report,null,2);
  writeFileSync(output,serialized,{flag:'wx'});
  console.log(JSON.stringify({reportSha256:sha(serialized),results:results.map(({collection,meanRecallAt5,meanReciprocalRankOfExactNearest,latencyMs,vectorCosineMin}) =>
    ({collection,meanRecallAt5,meanReciprocalRankOfExactNearest,latencyMs,vectorCosineMin})),writesPerformed:false}));
} finally {
  await db.query('ROLLBACK').catch(()=>{});
  await db.end();
}
