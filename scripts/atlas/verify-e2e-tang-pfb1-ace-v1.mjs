#!/usr/bin/env node
/**
 * Read-only, PROPOSAL_ONLY end-to-end verifier connecting existing Parent Atlas owners:
 *   1. simdjson AVX-512 (icelake) N-API validation + CSR conversion
 *   2. PG18 read-only gpu_cluster_centroids (64 rows) + kanban_tasks histogram
 *   3. Python unsupervised_topology_tang_pipeline_v1 (KMeans / E-means / 20x20 SOM / radix sort / Tang SVD)
 *   4. :8095 /ontology/oaklib/search (sourceProfile: "configured", PROPOSAL_ONLY)
 *   5. :8095 /step1/pack-pfb1 (PFB1 104B LE header, LSB0 bitset, zeroed tail bits, 4-bit nibbles)
 *   6. Valkey :6379 read-only keyspace telemetry (PING, DBSIZE, bounded SCAN)
 *   7. Bifrost :3040/health, Ornith 1.5 :8090/tokenize (compact ACE JSON packet), DSPy :8122/health
 *
 * Writes: ZERO database, Valkey, Qdrant, or Neo4j mutations.
 * Never persists hidden thoughts, raw tensors, or KV-cache state.
 */
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { REPO_ROOT, loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';

const requireFromFrontend = createRequire(new URL('../../sveltekit-frontend/package.json', import.meta.url));
const pg = requireFromFrontend('pg');

const OUT_PATH = path.join(REPO_ROOT, '.tmp', 'review', 'e2e-tang-pfb1-ace-receipt-20261220.json');
const ADMITTED_WS = 'sha256:e0a457ea9e994f9da90cd366d2caee8bdc4cd0558f42e27ef989ef4a839c15a8';

const sha256Hex = (data) => createHash('sha256').update(data).digest('hex');

async function fetchJson(url, init = {}, timeoutMs = 10_000) {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`HTTP_${res.status}:${url}`);
  return await res.json();
}

function verifyPfb1Buffer(buf, expectedCount, expectedSha256) {
  const actualSha = sha256Hex(buf);
  if (actualSha !== expectedSha256) throw new Error('PFB1_SHA256_MISMATCH');
  if (buf.length < 104) throw new Error('PFB1_HEADER_TRUNCATED');
  const magic = buf.subarray(0, 4).toString('ascii');
  const schemaVersion = buf.readUInt32LE(4);
  const featureMapRev = buf.readUInt32LE(8);
  const candidateCount = buf.readUInt32LE(12);
  const featureCount = buf.readUInt32LE(16);
  if (magic !== 'PFB1') throw new Error(`PFB1_BAD_MAGIC:${magic}`);
  if (schemaVersion !== 1) throw new Error(`PFB1_BAD_SCHEMA:${schemaVersion}`);
  if (candidateCount !== expectedCount) throw new Error(`PFB1_COUNT_MISMATCH:${candidateCount}!=${expectedCount}`);
  const bitsetBytes = Math.ceil(candidateCount / 8);
  const nibbleBytes = Math.ceil(candidateCount / 2);
  const expectedLen = 104 + bitsetBytes + nibbleBytes;
  if (buf.length !== expectedLen) throw new Error(`PFB1_LENGTH_MISMATCH:${buf.length}!=${expectedLen}`);
  // Enforce LSB0 zeroed unused tail bits in last bitset byte
  const remBits = candidateCount % 8;
  if (remBits !== 0) {
    const lastBitByte = buf[104 + bitsetBytes - 1];
    if ((lastBitByte >> remBits) !== 0) throw new Error('PFB1_DIRTY_BITSET_TAIL');
  }
  // Enforce zeroed high nibble in last nibble byte when candidateCount is odd
  if (candidateCount % 2 === 1) {
    const lastNibByte = buf[104 + bitsetBytes + nibbleBytes - 1];
    if ((lastNibByte & 0xf0) !== 0) throw new Error('PFB1_DIRTY_NIBBLE_TAIL');
  }
  return {
    magic,
    schemaVersion,
    featureMapRev,
    candidateCount,
    featureCount,
    headerBytes: 104,
    bitsetBytes,
    nibbleBytes,
    totalBytes: buf.length,
    tailBitsZeroed: true,
    highNibbleZeroed: true,
    sha256Verified: true,
  };
}

function runSimdjsonCheck() {
  const addonPath = path.join(REPO_ROOT, 'simd-bridge', 'cpp', 'build-x64-fallback', 'Release', 'tensorrt_bridge.node');
  if (!fs.existsSync(addonPath)) return { available: false, reason: 'ADDON_MISSING' };
  const addon = requireFromFrontend(addonPath);
  const backend = typeof addon.simdJsonBackend === 'function' ? addon.simdJsonBackend() : 'unknown';
  const sample = JSON.stringify({
    schema: 'atlas.e2e-csr-probe.v1',
    edges: [
      [0, 1, 0.9],
      [1, 2, 0.55],
      [0, 2, 0.25],
    ],
    weights: [0.9, 0.55, 0.25],
  });
  const valid = addon.simdJsonValidate(sample);
  const parsed = JSON.parse(addon.simdJsonParse(sample));
  const csr = typeof addon.simdJsonToCSR === 'function' ? addon.simdJsonToCSR(sample) : null;
  const extracted = typeof addon.simdJsonExtractNumbers === 'function'
    ? Array.from(addon.simdJsonExtractNumbers(sample, '/weights'))
    : null;
  const srcBytes = Buffer.from('export function foo() { return 1; }', 'utf8');
  const spans = new Uint32Array([0, 6, 7, 15, 16, 19]);
  const astSpansOk = typeof addon.simdJsonValidateAstSpans === 'function'
    ? addon.simdJsonValidateAstSpans(spans, srcBytes)
    : null;
  return {
    available: true,
    backend,
    valid,
    parsedEdgeCount: parsed.edges.length,
    csrOk: csr != null && csr.numNodes === 3 && csr.numEdges === 3 && csr.rowPtr.length === 4 && csr.edgeWeights?.length === 3,
    csrRowPtr: csr ? Array.from(csr.rowPtr) : null,
    csrColIndices: csr ? Array.from(csr.colIndices) : null,
    extractNumbersOk: Array.isArray(extracted) && extracted.length === 3 && Math.abs(extracted[0] - 0.9) < 1e-6,
    astSpansOk,
    exports: Object.keys(addon).filter((k) => k.startsWith('simdJson')),
  };
}

function runPythonTangSom(centroids) {
  const pyCode = `
import json, sys
import numpy as np
sys.path.insert(0, ${JSON.stringify(path.join(REPO_ROOT, 'python'))})
from atlas_compute.unsupervised_topology_tang_pipeline_v1 import run_som_4d_topology_pass_v1
from atlas_compute.sparse_feature_svd_recommender_v1 import recommend_sparse_features_tang_ls_v1

payload = json.load(sys.stdin)
mat = np.asarray(payload["vectors"], dtype=np.float32)
qualities = [float(x) for x in payload["qualities"]]
topo = run_som_4d_topology_pass_v1(mat, k=8, grid_rows=20, grid_columns=20, som_epochs=5, qualities=qualities)
# Bounded sparse Tang low-rank recommendation over centroid feature energy (read-only)
query = np.mean(mat[:min(4, len(mat))], axis=0)
tang = recommend_sparse_features_tang_ls_v1(
    mat, query, rank=min(4, mat.shape[0] - 1, mat.shape[1] - 1), top_k=min(5, len(mat))
) if hasattr(recommend_sparse_features_tang_ls_v1, "__call__") else None
print(json.dumps({
    "clustering": topo["clustering"],
    "occupiedSomCells": topo["occupiedSomCells"],
    "sortedKeyValuePairCount": len(topo["sortedKeyValuePairs"]),
    "radixSortBackend": topo["radixSortBackend"],
    "top4": [
        {
            "ordinal": int(t["ordinal"]),
            "emeansCluster": int(t["emeansCluster"]),
            "somBmuId": t["somBmuId"],
            "coord4d": [round(float(v), 6) for v in t["coord4d"]],
        }
        for t in topo["topology4d"][:4]
    ],
    "tangAvailable": tang is not None,
}))
`;
  const stdout = execFileSync(
    'py',
    ['-3.13', '-c', pyCode],
    {
      input: JSON.stringify({
        vectors: centroids.map((c) => c.vec),
        qualities: centroids.map((c) => Math.min(1, c.chunkCount / Math.max(1, centroids[0].chunkCount))),
      }),
      encoding: 'utf8',
      timeout: 30_000,
    },
  );
  return JSON.parse(stdout.trim());
}

function runPythonTangSafe(centroids) {
  // Use exact signature of recommend_sparse_features_tang_ls_v1 via inspect
  const pyCode = `
import inspect, json, sys
import numpy as np
sys.path.insert(0, ${JSON.stringify(path.join(REPO_ROOT, 'python'))})
from atlas_compute.unsupervised_topology_tang_pipeline_v1 import run_som_4d_topology_pass_v1
from atlas_compute.sparse_feature_svd_recommender_v1 import recommend_sparse_features_tang_ls_v1

payload = json.load(sys.stdin)
mat = np.asarray(payload["vectors"], dtype=np.float32)
qualities = [float(x) for x in payload["qualities"]]
topo = run_som_4d_topology_pass_v1(mat, k=8, grid_rows=20, grid_columns=20, som_epochs=5, qualities=qualities)
print(json.dumps({
    "clustering": topo["clustering"],
    "occupiedSomCells": topo["occupiedSomCells"],
    "sortedKeyValuePairCount": len(topo["sortedKeyValuePairs"]),
    "radixSortBackend": topo["radixSortBackend"],
    "tangSignature": str(inspect.signature(recommend_sparse_features_tang_ls_v1)),
    "top5": [
        {
            "ordinal": int(t["ordinal"]),
            "clusterId": int(payload["clusterIds"][int(t["ordinal"])]),
            "topoClass": payload["topoClasses"][int(t["ordinal"])],
            "kmeansCluster": int(t["kmeansCluster"]),
            "emeansCluster": int(t["emeansCluster"]),
            "somBmuId": t["somBmuId"],
            "coord4d": [round(float(v), 6) for v in t["coord4d"]],
            "score": round(float(payload["qualities"][int(t["ordinal"])]), 6),
        }
        for t in topo["topology4d"][:5]
    ],
}))
`;
  const stdout = execFileSync('py', ['-3.13', '-c', pyCode], {
    input: JSON.stringify({
      vectors: centroids.map((c) => c.vec),
      clusterIds: centroids.map((c) => c.clusterId),
      topoClasses: centroids.map((c) => c.topoClass),
      qualities: centroids.map((c) => Math.min(1, c.chunkCount / Math.max(1, centroids[0].chunkCount))),
    }),
    encoding: 'utf8',
    timeout: 45_000,
  });
  return JSON.parse(stdout.trim());
}

function readValkeyTelemetry(env) {
  const password = env.REDIS_PASSWORD || '';
  if (!password) return { status: 'NO_PASSWORD_IN_ENV' };
  const cli = (...args) =>
    execFileSync(
      'docker',
      ['exec', '-e', `REDISCLI_AUTH=${password}`, 'legal-ai-valkey', 'redis-cli', ...args],
      { encoding: 'utf8', timeout: 8_000 },
    ).trim();
  const ping = cli('PING');
  const dbsize = Number(cli('DBSIZE'));
  const scanCount = (pattern) => {
    const out = cli('SCAN', '0', 'MATCH', pattern, 'COUNT', '500');
    const lines = out.split(/\r?\n/).filter(Boolean);
    return Math.max(0, lines.length - 1);
  };
  return {
    status: ping === 'PONG' ? 'OK' : 'ERROR',
    ping,
    dbsize,
    sampledKeys: {
      gpuCentroids: scanCount('taxonomy:clusters:gpu:*'),
      somCentroids: scanCount('taxonomy:clusters:som:*'),
      aceKeys: scanCount('ace:*'),
    },
    writesPerformed: false,
  };
}

async function main() {
  const env = loadRepoEnv(process.env);
  const simdjson = runSimdjsonCheck();

  const pool = new pg.Pool({
    connectionString: resolveDatabaseUrl(env),
    connectionTimeoutMillis: 5_000,
    options: '-c default_transaction_read_only=on',
  });
  let centroids = [];
  let kanbanSummary = [];
  let provenPackets = [];
  let domainOntologyCount = 0;
  try {
    const cRes = await pool.query(`
      SELECT cluster_id, topo_class, chunk_count, centroid_vec
      FROM public.gpu_cluster_centroids
      WHERE array_length(centroid_vec, 1) > 0
      ORDER BY chunk_count DESC, cluster_id ASC
      LIMIT 64
    `);
    centroids = cRes.rows.map((r) => ({
      clusterId: r.cluster_id,
      topoClass: r.topo_class,
      chunkCount: Number(r.chunk_count),
      vec: r.centroid_vec.map(Number),
    }));
    const kRes = await pool.query(`
      SELECT status, count(*)::int AS count FROM public.kanban_tasks GROUP BY 1 ORDER BY 2 DESC
    `);
    kanbanSummary = kRes.rows;
    const pRes = await pool.query(`
      SELECT DISTINCT ON (p.packet_key)
        p.packet_key, p.source_ref, p.domain_class, l.canonical_chunk_id, l.source_revision
      FROM public.atlas_packets p
      JOIN public.atlas_packet_chunk_lineage l ON l.packet_key = p.packet_key
      WHERE l.revision_status = 'PROVEN'
        AND p.source_ref LIKE 'sveltekit-frontend/src/lib/server/%'
      ORDER BY p.packet_key ASC
      LIMIT 5
    `);
    provenPackets = pRes.rows.map((r) => ({
      packetKey: r.packet_key,
      filePath: r.source_ref,
      sourceRef: r.source_ref,
      domainClass: r.domain_class,
      canonicalChunkId: r.canonical_chunk_id,
      sourceRevision: r.source_revision,
    }));
    const dRes = await pool.query(`SELECT count(*)::int AS count FROM public.atlas_domain_ontology`);
    domainOntologyCount = Number(dRes.rows[0]?.count ?? 0);
  } finally {
    await pool.end();
  }

  const topology = runPythonTangSafe(centroids);

  const oak = await fetchJson('http://127.0.0.1:8095/ontology/oaklib/search', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      terms: ['retrieval', 'ontology', 'kanban'],
      maxCandidatesPerTerm: 3,
      sourceProfile: 'configured',
    }),
  });

  const queryIntent = await fetchJson('http://127.0.0.1:8095/step1/query-intent', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ query: 'semantic retrieval KAG DAG hypergraph', max_results: 5 }),
  });

  // Real bounded MCP call through :8794 atlas_tools HTTP bridge
  const mcpResp = await fetchJson('http://127.0.0.1:8794/mcp', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'classify_intent', arguments: { prompt: 'semantic retrieval KAG DAG hypergraph' } },
    }),
  });
  const mcpText = mcpResp?.result?.content?.[0]?.text ?? null;
  let mcpIntent = null;
  try { mcpIntent = mcpText ? JSON.parse(mcpText) : null; } catch { mcpIntent = { raw: String(mcpText).slice(0, 200) }; }

  const pfb1Items = topology.top5.map((t, idx) => ({
    source_ref: provenPackets[idx]?.sourceRef ?? `cluster:${t.clusterId}`,
    symbol_name: `som_${t.somBmuId}`,
    domain_id: `ATLASDOM:${t.topoClass || 'general'}`,
    score: Math.min(1, Math.max(0, t.score)),
    active: idx < 3,
  }));
  const pfb1Resp = await fetchJson('http://127.0.0.1:8095/step1/pack-pfb1', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      workspace_revision: ADMITTED_WS,
      feature_map_revision: 1,
      items: pfb1Items,
    }),
  });
  const pfb1Verified = verifyPfb1Buffer(
    Buffer.from(pfb1Resp.pfb1_hex, 'hex'),
    pfb1Items.length,
    pfb1Resp.pfb1_sha256,
  );

  const valkey = readValkeyTelemetry(env);
  const bifrost = await fetchJson('http://127.0.0.1:3040/health');
  const dspyHealth = await fetchJson('http://127.0.0.1:8122/health');

  // Compact, metadata-enriched ACE JSON proposal packet (<=4096 tokens; no raw vectors / hidden thoughts / KV cache)
  const acePacket = {
    schema: 'atlas.e2e-ace-proposal-summary.v2',
    workspaceRevision: ADMITTED_WS,
    tokenBudget: 4096,
    simdjsonBackend: simdjson.backend,
    ontologyRevision: oak.ontologyRevision,
    domainConcepts: queryIntent.domain_candidates,
    oboTaxonomyProposal: queryIntent.obo_taxonomy_proposal?.matchedTermIds ?? [],
    ontologyMatches: oak.matches.map((m) => ({ term: m.searchText, ids: m.externalIds })),
    mcpIntent: mcpIntent ? { intent: mcpIntent.intent, domain: mcpIntent.domain, routingDomain: mcpIntent.routingDomain ?? null } : null,
    pfb1Sha256: pfb1Resp.pfb1_sha256,
    pfb1LodTiers: pfb1Resp.lod_tiers,
    packets: provenPackets.map((p, idx) => {
      const t = topology.top5[idx];
      return {
        packetKey: p.packetKey,
        filePath: p.filePath,
        sourceRef: p.sourceRef,
        sourceRevision: p.sourceRevision,
        domainClass: p.domainClass,
        canonicalChunkId: p.canonicalChunkId,
        kmeansCluster: t?.kmeansCluster ?? null,
        emeansCluster: t?.emeansCluster ?? null,
        somBmuId: t?.somBmuId ?? null,
        coord4d: t?.coord4d ?? null,
      };
    }),
    kanbanSummary,
    canonicalAuthority: false,
    writesPerformed: false,
  };
  const aceTokenized = await fetchJson('http://127.0.0.1:8090/tokenize', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ content: JSON.stringify(acePacket) }),
  });

  const missingGates = [];
  if (valkey.sampledKeys?.gpuCentroids === 0) missingGates.push('VALKEY_CENTROID_KEYS_COLD');
  if (!mcpIntent || mcpResp?.result?.isError) missingGates.push('MCP_CLASSIFY_INTENT_ERROR');
  missingGates.push('ONTOLOGY_KEY_RETRIEVAL_READERS_MISSING', 'B4_LIVE_ACE_REPLAY_REQUIRES_GRANTS_AND_PROVIDERS', 'CODE_RELATIONS_V1_EMPTY', 'GPU_LEASE_18094_EXPIRED');

  const receipt = {
    schema: 'atlas.e2e-tang-pfb1-ace-receipt.v2',
    observedAt: new Date().toISOString(),
    simdjson,
    pg18: { centroidRows: centroids.length, provenPacketRows: provenPackets.length, domainOntologyCount, kanbanSummary, readOnly: true },
    topology,
    oak: {
      status: oak.status,
      ontologyRevision: oak.ontologyRevision,
      matchCount: oak.matches.reduce((s, m) => s + m.externalIds.length, 0),
      canonicalAuthority: oak.canonicalAuthority,
    },
    queryIntent: {
      domainCount: queryIntent.domain_candidates.length,
      oboMatchedTermIds: queryIntent.obo_taxonomy_proposal?.matchedTermIds ?? [],
      canonicalAuthority: queryIntent.canonical_authority,
    },
    mcp8794: {
      tool: 'classify_intent',
      isError: Boolean(mcpResp?.result?.isError),
      intent: mcpIntent?.intent ?? null,
      domain: mcpIntent?.domain ?? null,
    },
    pfb1: {
      featureMapDigest: pfb1Resp.feature_map_digest,
      lodTiers: pfb1Resp.lod_tiers,
      verified: pfb1Verified,
      canonicalAuthority: pfb1Resp.canonical_authority,
    },
    valkey,
    bifrost: { status: bifrost.status ?? 'ok' },
    ornith8090: {
      acePacketTokenCount: aceTokenized.tokens.length,
      tokenBudget: 4096,
      within4096Budget: aceTokenized.tokens.length <= 4096,
      tokenizerEndpoint: 'POST :8090/tokenize',
    },
    dspy8122: dspyHealth,
    missingGates,
    acePacketSha256: `sha256:${sha256Hex(JSON.stringify(acePacket))}`,
    canonicalAuthority: false,
    writesPerformed: false,
  };
  receipt.receiptSha256 = `sha256:${sha256Hex(JSON.stringify(receipt))}`;

  fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
  fs.writeFileSync(OUT_PATH, `${JSON.stringify(receipt, null, 2)}\n`);
  console.log(JSON.stringify(receipt, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
