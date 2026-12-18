import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';

const { Client } = createRequire(new URL('../../sveltekit-frontend/package.json', import.meta.url))('pg');
const [manifestPath, output] = process.argv.slice(2);
if (!manifestPath || !output) throw new Error('USAGE: node script manifest.json output.json');
const manifestBytes = readFileSync(manifestPath);
const manifest = JSON.parse(manifestBytes);
const candidates = manifest.candidateManifestSample;
if (!Array.isArray(candidates) || !candidates.length || candidates.length > 32
  || manifest.writesPerformed !== false || manifest.servingQualifiedRows !== candidates.length
  || candidates.some(c => !/^[0-9a-f-]{36}$/i.test(c.chunkId) || c.lineageBindingStatus !== 'EXACT_UNIQUE_BOUND')
  || new Set(candidates.map(c => c.chunkId)).size !== candidates.length) throw new Error('CANARY_MANIFEST_INVALID');
const db = new Client({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)) });
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
function cosine(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length || !a.length) throw new Error('VECTOR_SHAPE');
  let dot = 0, aa = 0, bb = 0;
  for (let i = 0; i < a.length; i++) {
    if (!Number.isFinite(a[i]) || !Number.isFinite(b[i])) throw new Error('VECTOR_NONFINITE');
    dot += a[i] * b[i]; aa += a[i] ** 2; bb += b[i] ** 2;
  }
  if (!aa || !bb) throw new Error('VECTOR_ZERO');
  return dot / Math.sqrt(aa * bb);
}
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const identity = (await db.query("SELECT current_database() AS database, current_setting('transaction_read_only') AS read_only")).rows[0];
  const ids = candidates.map(c => c.chunkId);
  const rows = (await db.query(`SELECT source_id::text AS id, model_revision, input_sha256, embedding_fp32::text AS vector
    FROM public.codebase_chunk_eg2_embeddings WHERE source_id=ANY($1::uuid[])
      AND representation_id='semantic_768_eg2_trt_rtx_v1'`, [ids])).rows;
  const byId = new Map();
  for (const row of rows) {
    const candidate = candidates.find(c => c.chunkId === row.id);
    if (!candidate || byId.has(row.id) || row.model_revision !== candidate.embeddingRevision
      || row.input_sha256 !== candidate.inputSha256) throw new Error('CANONICAL_IDENTITY_MISMATCH');
    const vector = JSON.parse(row.vector);
    if (vector.length !== 768) throw new Error('VECTOR_DIMENSIONS');
    cosine(vector, vector);
    byId.set(row.id, vector);
  }
  if (byId.size !== ids.length) throw new Error('CANONICAL_ROWS_MISSING');
  const results = [];
  for (const [collection, dimensions] of [['codebase_chunks_eg2_768_turbo8', 768], ['codebase_chunks_eg2_mrl512_turbo8', 512]]) {
    const lookup = await fetch(`http://127.0.0.1:6333/collections/${collection}/points/scroll`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ filter: { must: [{ key: 'pg_id', match: { any: ids } }] },
        limit: 64, with_payload: ['pg_id'], with_vector: false }), signal: AbortSignal.timeout(30000),
    });
    if (!lookup.ok) throw new Error('QDRANT_LOOKUP_FAILED');
    const pointsById = new Map();
    for (const point of (await lookup.json()).result.points) {
      const id = point.payload?.pg_id;
      if (!byId.has(id) || pointsById.has(id)) throw new Error('QDRANT_IDENTITY_AMBIGUOUS');
      pointsById.set(id, point.id);
    }
    if (pointsById.size !== ids.length) throw new Error('QDRANT_POINTS_MISSING');
    const chunkByPoint = new Map([...pointsById].map(([chunk, point]) => [point, chunk]));
    const cases = [];
    for (const id of ids) {
      const query = byId.get(id).slice(0, dimensions);
      const exact = ids.map(other => ({ id: other, score: cosine(query, byId.get(other).slice(0, dimensions)) }))
        .sort((a,b) => b.score - a.score || a.id.localeCompare(b.id)).slice(0, Math.min(10, ids.length));
      const response = await fetch(`http://127.0.0.1:6333/collections/${collection}/points/query`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ query, using: 'content', filter: { must: [{ has_id: [...chunkByPoint.keys()] }] },
          limit: Math.min(10, ids.length), with_payload: false, with_vector: false }),
        signal: AbortSignal.timeout(30000),
      });
      if (!response.ok) throw new Error(`QDRANT_QUERY_FAILED_${response.status}`);
      const points = (await response.json()).result.points;
      if (!Array.isArray(points) || points.some(p => !chunkByPoint.has(p.id)) || new Set(points.map(p => p.id)).size !== points.length
        || points.some(p => !Number.isFinite(p.score))) throw new Error('QDRANT_RESULT_INVALID');
      const expected = new Set(exact.map(p => p.id));
      cases.push({ queryId: id, recallAt10: points.filter(p => expected.has(chunkByPoint.get(p.id))).length / expected.size,
        returned: points.length, exactTop: exact.map(p => p.id), actualTop: points.map(p => chunkByPoint.get(p.id)) });
    }
    results.push({ collection, dimensions, queries: cases.length,
      meanRecallAt10: cases.reduce((s,c) => s+c.recallAt10,0)/cases.length, cases });
  }
  await db.query('ROLLBACK');
  const report = { schema: 'atlas.eg2-turbo8-canary-ranking.v1', identity,
    manifestSha256: digest(manifestBytes), scope: 'SELF_QUERY_FILTERED_32_ROW_DIAGNOSTIC',
    limitations: ['Self queries and restricted IDs do not measure full-corpus ANN recall or user relevance.',
      'Qdrant and PostgreSQL reads are not atomic.'], writesPerformed: false, productionAdmission: false, results };
  writeFileSync(output, JSON.stringify(report, null, 2), { flag: 'wx' });
  console.log(JSON.stringify(results.map(({ collection, queries, meanRecallAt10 }) => ({ collection, queries, meanRecallAt10 }))));
} finally {
  await db.query('ROLLBACK').catch(() => {});
  await db.end();
}
