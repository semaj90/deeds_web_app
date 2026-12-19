import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { createReadStream, readFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';
import { tieAwareRecallV1 } from './lib/eg2-ranking-agreement-v1.mjs';

const { Client } = createRequire(new URL('../../sveltekit-frontend/package.json', import.meta.url))('pg');
const [receiptPath, samplePath, output] = process.argv.slice(2);
if (!receiptPath || !samplePath || !output) throw new Error('USAGE: receipt sample output');
const receipt = JSON.parse(readFileSync(receiptPath, 'utf8'));
const sample = JSON.parse(readFileSync(samplePath, 'utf8')).candidateManifestSample;
if (!receipt.exhausted || receipt.productionAdmission !== false || !Array.isArray(sample) || sample.length > 16 || !sample.length
  || new Set(sample.map(c => c.chunkId)).size !== sample.length
  || sample.some(c => c.workspaceRevision !== receipt.workspaceRevision))
  throw new Error('INVALID_COHORT_OR_SAMPLE');
const hash = createHash('sha256'), ids = [], selected = new Set(sample.map(c => c.chunkId));
const modelRevisions = new Set();
// Hash the exact evidence stream while collecting its qualified identity universe.
const stream = createReadStream(receipt.evidencePath);
stream.on('data', bytes => hash.update(bytes));
const lines = createInterface({ input: stream, crlfDelay: Infinity });
for await (const line of lines) {
  const row = JSON.parse(line);
  if (!row.verified) continue;
  if (row.workspaceRevision !== receipt.workspaceRevision || row.representationId !== 'semantic_768_eg2_trt_rtx_v1')
    throw new Error('COHORT_IDENTITY_MISMATCH');
  ids.push(row.chunkRowId);
  modelRevisions.add(row.modelRevision);
}
if (hash.digest('hex') !== receipt.evidenceSha256 || ids.length !== receipt.verified
  || new Set(ids).size !== ids.length || modelRevisions.size !== 1
  || [...selected].some(id => !ids.includes(id))) throw new Error('COHORT_CHECKSUM_OR_MEMBERSHIP_INVALID');
const idSet = new Set(ids);
const percentile = (values, p) => [...values].sort((a, b) => a - b)[Math.max(0, Math.ceil(values.length * p) - 1)];
const db = new Client({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)) });
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await db.query("SET LOCAL statement_timeout='120s'");
  const identity = (await db.query("SELECT current_database() AS database, current_setting('transaction_read_only') AS read_only")).rows[0];
  const results = [];
  const exactByDimension = new Map();
  for (const [collection, dimensions] of [['codebase_chunks_eg2_768_turbo8', 768], ['codebase_chunks_eg2_mrl512_turbo8', 512]]) {
    const cases = [];
    const exactByQuery = new Map();
    exactByDimension.set(dimensions, exactByQuery);
    for (const queryId of selected) {
      const queryRow = (await db.query(`SELECT embedding_fp32::text AS vector FROM public.codebase_chunk_eg2_embeddings
        WHERE source_id=$1 AND representation_id='semantic_768_eg2_trt_rtx_v1' AND model_revision=$2`,
        [queryId, [...modelRevisions][0]])).rows;
      if (queryRow.length !== 1) throw new Error('QUERY_IDENTITY_AMBIGUOUS');
      const vector = JSON.parse(queryRow[0].vector).slice(0, dimensions);
      if (vector.length !== dimensions || vector.some(x => !Number.isFinite(x))) throw new Error('INVALID_QUERY_VECTOR');
      const literal = JSON.stringify(vector);
      const distance = dimensions === 768 ? 'embedding_fp32 <=> $1::vector' : 'subvector(embedding_fp32, 1, 512) <=> $1::vector';
      // The expression prevents an approximate index from becoming the oracle.
      const exactStart = performance.now();
      const exact = (await db.query(`SELECT source_id::text AS id, (${distance}) AS distance
        FROM public.codebase_chunk_eg2_embeddings WHERE source_id=ANY($2::uuid[])
          AND source_id<>$3::uuid AND representation_id='semantic_768_eg2_trt_rtx_v1' AND model_revision=$4
        ORDER BY (${distance}) + 0, source_id LIMIT 100`,
        [literal, ids, queryId, [...modelRevisions][0]])).rows;
      if (exact.length !== 100 || exact.some(r => !Number.isFinite(Number(r.distance)))) throw new Error('ORACLE_INCOMPLETE');
      exactByQuery.set(queryId, exact.map(r => r.id));
      const exactLatencyMs = performance.now() - exactStart;
      const normalized = Math.hypot(...vector);
      if (!normalized) throw new Error('ZERO_QUERY_VECTOR');
      const query = vector.map(x => x / normalized);
      const annStart = performance.now();
      const response = await fetch(`http://127.0.0.1:6333/collections/${collection}/points/query`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ query, using: 'content', filter: {
          must: [{ key: 'pg_id', match: { any: ids } }],
          must_not: [{ key: 'pg_id', match: { value: queryId } }],
        }, limit: 100, with_payload: ['pg_id'], with_vector: false }),
        signal: AbortSignal.timeout(120000),
      });
      if (!response.ok) throw new Error(`QDRANT_QUERY_FAILED_${response.status}`);
      const points = (await response.json()).result.points;
      const annLatencyMs = performance.now() - annStart;
      const actual = points.map(p => p.payload?.pg_id);
      if (points.some(p => !Number.isFinite(p.score))) throw new Error('INVALID_RESULT_SCORE');
      const recallAt = k => {
        const expected = new Set(exact.slice(0, k).map(r => r.id));
        return actual.slice(0, k).filter(id => expected.has(id)).length / k;
      };
      const expected = new Set(exact.slice(0, 10).map(r => r.id));
      if (new Set(actual).size !== actual.length || actual.some(id => !idSet.has(id))) throw new Error('INVALID_RESULT_IDENTITY');
      cases.push({ queryId, recallAt5: recallAt(5), recallAt10: recallAt(10), recallAt100: recallAt(100), returned: actual.length,
        tieAwareRecallAt5: tieAwareRecallV1(exact, actual, 5), tieAwareRecallAt10: tieAwareRecallV1(exact, actual, 10),
        tieAwareRecallAt100: tieAwareRecallV1(exact, actual, 100),
        exactLatencyMs, annLatencyMs, exactDistances: exact.map(r => Number(r.distance)), annScores: points.map(p => p.score),
        exactTop: [...expected], actualTop: actual.slice(0, 10) });
    }
    results.push({ collection, dimensions, cases, meanRecallAt5: cases.reduce((s,c) => s+c.recallAt5,0)/cases.length,
      meanRecallAt10: cases.reduce((s,c) => s+c.recallAt10,0)/cases.length,
      meanRecallAt100: cases.reduce((s,c) => s+c.recallAt100,0)/cases.length,
      exactLatencyP50Ms: percentile(cases.map(c => c.exactLatencyMs), .5), exactLatencyP95Ms: percentile(cases.map(c => c.exactLatencyMs), .95),
      annLatencyP50Ms: percentile(cases.map(c => c.annLatencyMs), .5), annLatencyP95Ms: percentile(cases.map(c => c.annLatencyMs), .95) });
  }
  // Compare exact projections independently of ANN approximation.
  const projectionAgreement = [...selected].map(queryId => {
    const baseline = exactByDimension.get(768).get(queryId);
    const projected = exactByDimension.get(512).get(queryId);
    const overlap = k => {
      const reference = new Set(baseline.slice(0, k));
      return projected.slice(0, k).filter(id => reference.has(id)).length / k;
    };
    return { queryId, exactProjectionRecallAt5: overlap(5), exactProjectionRecallAt10: overlap(10), exactProjectionRecallAt100: overlap(100) };
  });
  await db.query('ROLLBACK');
  const report = { schema: 'atlas.eg2-qualified-cohort-ranking.v1', identity, workspaceRevision: receipt.workspaceRevision,
    evidenceSha256: receipt.evidenceSha256, cohortSize: ids.length, modelRevision: [...modelRevisions][0],
    scope: 'SELF_QUERY_EXCLUDED_BYTE_QUALIFIED_COHORT', results, projectionAgreement, writesPerformed: false, productionAdmission: false,
    limitations: ['Historical projection metadata remains unqualified.', 'Self-derived queries are not judged relevance.', 'Cross-store reads are not atomic.',
      'Tie-aware recall considers ties within the returned exact top 100 only.'] };
  writeFileSync(output, JSON.stringify(report, null, 2), { flag: 'wx' });
  console.log(JSON.stringify(results.map(r => ({ collection: r.collection, queries: r.cases.length, meanRecallAt10: r.meanRecallAt10 }))));
} finally {
  await db.query('ROLLBACK').catch(() => {});
  await db.end();
}
