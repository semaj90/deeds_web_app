#!/usr/bin/env node
/**
 * Read-only Live Multi-Lane SearchRuntime Replay (Colab V3 P5).
 *
 * Connects:
 * - Go Retrieval :8100 (/search/codebase)
 * - Qdrant :6333 (codebase_chunks_eg2_768_q8 read-only query)
 * - NLP/AST/OAKLib :8095 (/ast/chunk + /ontology/oaklib/search)
 * - Neo4j :7474 (read-only MATCH neighborhood)
 * - PostgreSQL 18 (BEGIN READ ONLY + ROLLBACK source hydration)
 * - SearchRuntime (fuseSearchRuntimeCandidates single RRF owner)
 */

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Pool } from '../../sveltekit-frontend/node_modules/pg/lib/index.js';
import { fuseSearchRuntimeCandidates } from '../../sveltekit-frontend/src/lib/server/retrieval/search-runtime.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const OUT_PATH = resolve(
  ROOT, process.env.ATLAS_COLAB_V3_ARTIFACT_DIR || '.tmp/review/colab-v3-real-graph-artifacts',
  'searchruntime_live_replay_v3.json',
);

function loadEnvMap() {
  const txt = readFileSync(resolve(ROOT, 'sveltekit-frontend/.env'), 'utf8');
  const map = {};
  for (const line of txt.split(/\r?\n/)) {
    const m = line.match(/^([A-Z0-9_]+)=(.+)$/);
    if (m) map[m[1]] = m[2].trim().replace(/^['"]|['"]$/g, '');
  }
  return map;
}

const env = loadEnvMap();
const taskId = 'task-colab-v3-live-replay-01';
const userQuery = 'BuildEG2MRLPointStruct search-runtime.ts qdrant mrl retrieval';

const pool = new Pool({ connectionString: env.DATABASE_URL });
let anchorRow = null;
let anchorVec = null;
const hydratedByPath = new Map();

const client = await pool.connect();
try {
  await client.query('BEGIN READ ONLY');
  const res = await client.query(`
    SELECT e.source_id::text, e.relative_path, e.domain, e.content_hash, e.embedding::text, cci.content
    FROM codebase_chunk_eg2_embeddings e
    JOIN codebase_chunk_index cci ON cci.id = e.source_id
    WHERE e.domain = 'retrieval'
    ORDER BY e.relative_path, e.source_id
    LIMIT 6
  `);
  anchorRow = res.rows[0];
  anchorVec = anchorRow.embedding.replace(/^\[|\]$/g, '').split(',').map(Number);
  for (const r of res.rows) {
    hydratedByPath.set(r.relative_path, r);
  }
  await client.query('ROLLBACK');
} finally {
  client.release();
  await pool.end();
}

// 1. Go Retrieval :8100
let goHits = [];
try {
  const goRes = await fetch('http://127.0.0.1:8100/search/codebase', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      query: userQuery,
      top_k: 5,
      task_id: taskId,
      request_id: 'req-colab-v3-01',
      representation_id: 'semantic_768',
    }),
  });
  if (goRes.ok) {
    const goJson = await goRes.json();
    goHits = Array.isArray(goJson.results) ? goJson.results : Array.isArray(goJson.hits) ? goJson.hits : [];
  }
} catch {
  goHits = [];
}

// 2. Qdrant :6333 read-only query
let qdrantHits = [];
try {
  const qRes = await fetch('http://127.0.0.1:6333/collections/codebase_chunks_eg2_768_q8/points/query', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: anchorVec, using: 'content', limit: 5, with_payload: true }),
  });
  if (qRes.ok) {
    const qJson = await qRes.json();
    qdrantHits = qJson?.result?.points ?? [];
  }
} catch {
  qdrantHits = [];
}

// 3. :8095 OAKLib search + AST chunk
let oakCount = 0;
let astChunkCount = 0;
try {
  const oakRes = await fetch('http://127.0.0.1:8095/ontology/oaklib/search', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ terms: ['retrieval', 'mrl'], max_candidates_per_term: 3 }),
  });
  if (oakRes.ok) {
    const oj = await oakRes.json();
    oakCount = Array.isArray(oj.matches) ? oj.matches.length : Array.isArray(oj.results) ? oj.results.length : 1;
  }
  const srcBytes = Buffer.from(anchorRow.content || '', 'utf8');
  const srcRev = `sha256:${createHash('sha256').update(srcBytes).digest('hex')}`;
  const astRes = await fetch('http://127.0.0.1:8095/ast/chunk', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      source: anchorRow.content,
      file_path: anchorRow.relative_path,
      language: 'typescript',
      source_ref: anchorRow.relative_path,
      source_revision: srcRev,
      workspace_revision: 'main',
    }),
  });
  if (astRes.ok) {
    const aj = await astRes.json();
    astChunkCount = Array.isArray(aj.chunks) ? aj.chunks.length : 0;
  }
} catch {
  // leave counts at 0
}

// 4. Neo4j :7474 read-only neighborhood count
let neo4jCount = 0;
try {
  const nu = env.NEO4J_USER || env.NEO4J_USERNAME || 'neo4j';
  const npw = env.NEO4J_PASSWORD || 'neo4j';
  const nRes = await fetch('http://127.0.0.1:7474/db/neo4j/tx/commit', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Basic ${Buffer.from(`${nu}:${npw}`).toString('base64')}`,
    },
    body: JSON.stringify({
      statements: [
        { statement: 'MATCH (p:Packet)-[r:FROM_SOURCE]->(s:SourceRef) RETURN p.packet_key, s.source_ref LIMIT 5' },
      ],
    }),
  });
  if (nRes.ok) {
    const nj = await nRes.json();
    neo4jCount = nj?.results?.[0]?.data?.length ?? 0;
  }
} catch {
  neo4jCount = 0;
}

// 5. Fuse through canonical SearchRuntime RRF owner
const runtimeInputs = [];
qdrantHits.forEach((pt, idx) => {
  const ref = pt?.payload?.relative_path || pt?.payload?.file_path || `qdrant_${pt.id}`;
  runtimeInputs.push({
    id: String(pt.id),
    packetKey: String(pt?.payload?.packet_key || pt.id),
    sourceRef: String(ref),
    score: Number(pt.score ?? (0.9 - idx * 0.05)),
    rank: idx + 1,
    scoreSource: 'qdrant',
    summary: '',
    content: String(hydratedByPath.get(ref)?.content || pt?.payload?.content || ''),
    identityStatus: 'canonical',
    sourceRevision: hydratedByPath.get(ref)?.content_hash || 'sha256:unknown',
    workspaceRevision: null,
  });
});
goHits.slice(0, 5).forEach((gh, idx) => {
  const ref = gh.relative_path || gh.source_ref || anchorRow.relative_path;
  runtimeInputs.push({
    id: String(gh.id || gh.chunk_id || `go_${idx}`),
    packetKey: String(gh.packet_key || gh.id || `go_${idx}`),
    sourceRef: String(ref),
    score: Number(gh.score ?? (0.85 - idx * 0.05)),
    rank: idx + 1,
    scoreSource: 'postgres',
    summary: '',
    content: String(gh.content || hydratedByPath.get(ref)?.content || ''),
    identityStatus: 'canonical',
    sourceRevision: hydratedByPath.get(ref)?.content_hash || 'sha256:unknown',
    workspaceRevision: null,
  });
});

const fused = fuseSearchRuntimeCandidates(runtimeInputs);
const report = {
  schema: 'atlas.colab-v3-searchruntime-live-replay.v1',
  taskId,
  userQuery,
  goHitCount: goHits.length,
  qdrantHitCount: qdrantHits.length,
  oakCandidateCount: oakCount,
  astChunkCount,
  neo4jEdgeSampleCount: neo4jCount,
  fusedTop5: fused.slice(0, 5).map((c) => ({
    packetKey: c.packetKey,
    sourceRef: c.sourceRef,
    fusionScore: c.fusionScore,
  })),
  canonicalAuthority: false,
  writesPerformed: false,
};
await mkdir(dirname(OUT_PATH), { recursive: true });
await writeFile(OUT_PATH, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
console.log(JSON.stringify(report));
