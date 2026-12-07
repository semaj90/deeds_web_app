#!/usr/bin/env node
// Read-only end-to-end EG2 retrieval + Qdrant parity + ParadeDB BM25 + :8095 AST replay (v1).
// Never writes to PG18, Qdrant, Valkey, or Neo4j; writes only a local JSON receipt under .tmp/review/.

import { createRequire } from 'node:module';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(import.meta.url);
const dotenv = require(path.join(rootDir, 'sveltekit-frontend/node_modules/dotenv'));
dotenv.config({
  path: [
    path.join(rootDir, 'sveltekit-frontend/.env.local'),
    path.join(rootDir, 'sveltekit-frontend/.env'),
    path.join(rootDir, '.env.local'),
    path.join(rootDir, '.env'),
  ],
  quiet: true,
});
const pg = require(path.join(rootDir, 'sveltekit-frontend/node_modules/pg'));

const args = new Map(
  process.argv.slice(2).map((a) => {
    const [k, ...rest] = a.replace(/^--/, '').split('=');
    return [k, rest.join('=') || 'true'];
  }),
);
const queryText = args.get('query') ?? 'task: code retrieval | query: createSearchRuntime fuseSearchRuntimeCandidates RRF retrieval';
const bm25Term = args.get('bm25') ?? 'createSearchRuntime';
const outPath = path.resolve(rootDir, args.get('out') ?? '.tmp/review/eg2-end-to-end-live-replay-20261206.json');

// 1. Live :18094 TensorRT-RTX embedding
const t0 = performance.now();
const embRes = await fetch('http://127.0.0.1:18094/embed', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ texts: [queryText], dims: [768, 512, 256, 128] }),
});
const embJson = await embRes.json();
const embedMs = Number((performance.now() - t0).toFixed(2));
const vec768 = embJson.embeddings['768'][0];
const vecNorm = Number(Math.sqrt(vec768.reduce((a, x) => a + x * x, 0)).toFixed(6));
const vecLiteral = `[${vec768.join(',')}]`;

// 2. Live PG18 EG2 HNSW + ParadeDB BM25 (READ ONLY)
const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
await client.query('BEGIN READ ONLY');
await client.query("SET LOCAL hnsw.iterative_scan = 'relaxed_order'");

const tPg = performance.now();
const pgEg2 = (
  await client.query(
    `SELECT source_id::text AS id, relative_path, domain, language,
            round((1 - (embedding <=> $1::halfvec(768)))::numeric, 6) AS cosine_sim
       FROM public.codebase_chunk_eg2_embeddings
      WHERE representation_id = 'semantic_768_eg2_trt_rtx_v1'
      ORDER BY embedding <=> $1::halfvec(768), source_id
      LIMIT 10`,
    [vecLiteral],
  )
).rows;
const pgEg2Ms = Number((performance.now() - tPg).toFixed(2));

const tBm25 = performance.now();
const bm25Rows = (
  await client.query(
    `SELECT id::text AS id, relative_path, round(paradedb.score(id)::numeric, 4) AS bm25_score
       FROM public.codebase_chunk_index
      WHERE id @@@ paradedb.parse($1)
      ORDER BY bm25_score DESC
      LIMIT 10`,
    [bm25Term],
  )
).rows;
const bm25Ms = Number((performance.now() - tBm25).toFixed(2));
await client.query('ROLLBACK');
await client.end();

// 3. Live Qdrant EG2 MRL collection query
const tQd = performance.now();
const qdRes = await fetch('http://127.0.0.1:6333/collections/atlas_codebase_eg2_mrl_v1/points/query', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ query: vec768, using: 'eg2_768', limit: 10, with_payload: true }),
});
const qdJson = await qdRes.json();
const qdrantMs = Number((performance.now() - tQd).toFixed(2));
const qdHits = (qdJson.result?.points ?? []).map((p) => ({
  sourceId: p.payload?.chunk_id ?? p.payload?.source_id ?? String(p.id),
  projectionPointId: String(p.id),
  relativePath: p.payload?.source_path ?? p.payload?.source_ref ?? p.payload?.relative_path ?? null,
  score: Number((p.score ?? 0).toFixed(6)),
}));
const pgIdSet = new Set(pgEg2.map((r) => r.id));
const pgQdrantOverlap = qdHits.filter((h) => pgIdSet.has(h.sourceId)).length;

// 4. Single-vote RRF fusion (1 semantic lane + 1 lexical lane)
const rrf = new Map();
const pathById = new Map();
pgEg2.forEach((r, i) => {
  rrf.set(r.id, (rrf.get(r.id) ?? 0) + 1 / (60 + i + 1));
  pathById.set(r.id, r.relative_path);
});
bm25Rows.forEach((r, i) => {
  rrf.set(r.id, (rrf.get(r.id) ?? 0) + 1 / (60 + i + 1));
  pathById.set(r.id, r.relative_path);
});
const fusedTop5 = [...rrf.entries()]
  .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
  .slice(0, 5)
  .map(([id, score]) => ({ id, relativePath: pathById.get(id), rrfScore: Number(score.toFixed(6)) }));

// 5. Live :8095/ast/chunk on top fused local file
let astTopFile = null;
for (const hit of fusedTop5) {
  const fullPath = hit.relativePath ? path.resolve(rootDir, hit.relativePath) : null;
  if (fullPath && existsSync(fullPath) && fullPath.endsWith('.ts')) {
    const bytes = readFileSync(fullPath);
    const sourceRevision = `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
    const astRes = await fetch('http://127.0.0.1:8095/ast/chunk', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        source: bytes.toString('utf8'),
        language: 'typescript',
        filePath: hit.relativePath,
        sourceRevision,
      }),
    });
    const astJson = await astRes.json();
    astTopFile = {
      filePath: hit.relativePath,
      sourceRevision,
      astStatus: astRes.status,
      astChunkCount: (astJson.chunks ?? []).length,
      sampleSymbols: (astJson.chunks ?? [])
        .slice(0, 5)
        .map((c) => c.symbol ?? c.qualified_symbol ?? c.node_kind)
        .filter(Boolean),
    };
    break;
  }
}

const receipt = {
  schema: 'atlas.eg2-end-to-end-live-replay.v1',
  generatedAt: new Date().toISOString(),
  writesPerformed: false,
  canonicalAuthority: false,
  queryText,
  bm25Term,
  rtxWorker: {
    status: embRes.status,
    leaseGen: embJson.gpu_lease_generation,
    dim: vec768.length,
    norm: vecNorm,
    elapsedMs: embedMs,
  },
  pg18Eg2: { elapsedMs: pgEg2Ms, top3: pgEg2.slice(0, 3) },
  qdrantEg2: {
    status: qdRes.status,
    elapsedMs: qdrantMs,
    pgQdrantTop10Overlap: pgQdrantOverlap,
    top3: qdHits.slice(0, 3),
  },
  paradedbBm25: { elapsedMs: bm25Ms, top3: bm25Rows.slice(0, 3) },
  fusedTop5,
  astTopFile,
};
mkdirSync(path.dirname(outPath), { recursive: true });
writeFileSync(outPath, `${JSON.stringify(receipt, null, 2)}\n`);
console.log(JSON.stringify(receipt, null, 2));
