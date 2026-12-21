#!/usr/bin/env npx tsx
/**
 * Live read-only smoke connecting our new TypeScript binary ACE synthesis pipeline
 * to real PG18 (`int4range` overlap, zero DDL), real C++ `atlas_native_core.node`,
 * and live Docker `:8095/step1/pack-pfb1` HTTP wire decoding.
 *
 * Writes: ZERO database, Valkey, Qdrant, or Neo4j mutations.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { REPO_ROOT, loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';
import { buildPg18LineRangeOverlapV1 } from '../../sveltekit-frontend/src/lib/server/atlas/synthesis/pg18-range-overlap-query-v1.js';
import {
  decodePfb1BlockV1,
  runEndToEndBinaryAceSynthesisV1,
} from '../../sveltekit-frontend/src/lib/server/atlas/synthesis/end-to-end-binary-ace-pipeline-v1.js';

const OUT_PATH = path.join(REPO_ROOT, '.tmp', 'review', 'binary-ace-pipeline-live-receipt-20261220.json');
const SIDECAR_URL = process.env.ATLAS_NLP_SIDECAR_URL ?? 'http://127.0.0.1:8095';
const ADMITTED_WS = 'sha256:e0a457ea9e994f9da90cd366d2caee8bdc4cd0558f42e27ef989ef4a839c15a8';

function hammingDigest16(text: string): Uint8Array {
  return new Uint8Array(createHash('sha256').update(text, 'utf8').digest().subarray(0, 16));
}

async function main() {
  const env = loadRepoEnv(process.env);
  const requireFromFrontend = createRequire(new URL('../../sveltekit-frontend/package.json', import.meta.url));
  const pg = requireFromFrontend('pg');

  const linePred = buildPg18LineRangeOverlapV1({
    table: 'codebase_chunk_index',
    startLine: 1,
    endLine: 50,
    paramOffset: 1,
  });

  const pool = new pg.Pool({
    connectionString: resolveDatabaseUrl(env),
    max: 2,
    connectionTimeoutMillis: 8_000,
    options: '-c default_transaction_read_only=on',
  });

  let rows: Array<{
    chunk_id: string;
    source_ref: string;
    line_start: number;
    line_end: number;
    content: string | null;
  }> = [];

  try {
    const res = await pool.query(
      `SELECT chunk_id::text, source_ref, line_start, line_end, left(coalesce(content, ''), 240) AS content
       FROM public.codebase_chunk_index
       WHERE source_ref IS NOT NULL
         AND ${linePred.sqlPredicate}
       ORDER BY chunk_id
       LIMIT 5`,
      [...linePred.params],
    );
    rows = res.rows;
  } finally {
    await pool.end();
  }

  if (rows.length === 0) throw new Error('NO_PG18_RANGE_ROWS_RETURNED');

  const candidates = rows.map((r, idx) => ({
    candidateOrdinal: idx,
    canonicalId: r.chunk_id,
    sourceRef: r.source_ref,
    eligible: idx < 4,
    nesLutByte: (idx * 3 + 1) % 16,
    nibbleScore: Math.max(0, 15 - idx * 2),
    kmeansClusterId: idx % 3,
    somBmuId: (idx * 17) % 400,
    semanticScore: Number((0.92 - idx * 0.07).toFixed(4)),
    evidenceExcerpt: (r.content ?? '').slice(0, 180) || `${r.source_ref}:${r.line_start}-${r.line_end}`,
    hamming128: hammingDigest16(`${r.chunk_id}:${r.source_ref}`),
  }));

  const synthesis = runEndToEndBinaryAceSynthesisV1({
    runId: 'live_binary_ace_smoke_v1',
    conceptId: 'concept:live-pg18-range-pfb1',
    featureMapRev: 1,
    featureCount: 2,
    candidates,
    topK: 3,
    daryArity: 4,
    queryHamming128: hammingDigest16('verified context service pg18 range'),
    lineRange: { startLine: 1, endLine: 50 },
  });

  // Cross-verify live Docker :8095/step1/pack-pfb1 wire bytes decoded by our TS decodePfb1BlockV1
  const sidecarRes = await fetch(`${SIDECAR_URL}/step1/pack-pfb1`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    signal: AbortSignal.timeout(10_000),
    body: JSON.stringify({
      workspace_revision: ADMITTED_WS,
      feature_map_revision: 1,
      items: candidates.map((c) => ({
        source_ref: c.sourceRef,
        symbol_name: c.canonicalId.slice(0, 24),
        domain_id: 'ATLASDOM:retrieval',
        score: Number((c.nibbleScore / 15).toFixed(4)),
        active: c.eligible,
      })),
    }),
  });
  if (!sidecarRes.ok) throw new Error(`SIDECAR_PFB1_HTTP_${sidecarRes.status}`);
  const sidecarJson = (await sidecarRes.json()) as { pfb1_hex: string; pfb1_sha256: string };
  const sidecarBuf = Buffer.from(sidecarJson.pfb1_hex, 'hex');
  const sidecarDecoded = decodePfb1BlockV1(sidecarBuf, 1);

  const bitsMatch = JSON.stringify(sidecarDecoded.bits) === JSON.stringify(synthesis.pfb1Verified.bits);
  const nibblesMatch = JSON.stringify(sidecarDecoded.nibbles) === JSON.stringify(synthesis.pfb1Verified.nibbles);
  const exactByteShaMatch = synthesis.pfb1Sha256 === sidecarJson.pfb1_sha256;
  const shaMatch = sidecarDecoded.blockSha256 === sidecarJson.pfb1_sha256;
  if (!bitsMatch || !nibblesMatch || !shaMatch || !exactByteShaMatch) {
    throw new Error(`LIVE_PFB1_PARITY_MISMATCH:bitsMatch=${bitsMatch}:nibblesMatch=${nibblesMatch}:shaMatch=${shaMatch}:exactByteShaMatch=${exactByteShaMatch}`);
  }

  const receipt = {
    schema: 'atlas.binary-ace-pipeline-live-receipt.v1',
    generatedAt: new Date().toISOString(),
    pg18RowsFetched: rows.length,
    pg18RangeType: linePred.rangeType,
    pg18Bounds: linePred.bounds,
    nativeBackend: synthesis.nativeBackend,
    radixOrderedOrdinals: synthesis.radixOrderedOrdinals,
    hammingDistances: synthesis.hammingDistances,
    topKIds: synthesis.topK.map((t) => t.canonicalId),
    tsPfb1ByteLength: synthesis.pfb1ByteLength,
    tsPfb1Sha256: synthesis.pfb1Sha256,
    sidecar8095Pfb1ByteLength: sidecarBuf.length,
    sidecar8095Pfb1Sha256: sidecarDecoded.blockSha256,
    sidecarDecodedBits: sidecarDecoded.bits,
    sidecarDecodedNibbles: sidecarDecoded.nibbles,
    liveBitsMatch: bitsMatch,
    liveNibblesMatch: nibblesMatch,
    liveExactByteShaMatch: exactByteShaMatch,
    liveSidecarShaVerified: shaMatch,
    acePacketChecksum: synthesis.aceContextPacket.packetChecksum,
    canonicalAuthority: false,
    writesPerformed: false,
    hiddenThoughtsPersisted: false,
    kvCachePersisted: false,
  };
  const body = JSON.stringify(receipt, null, 2);
  (receipt as Record<string, unknown>).receiptSha256 = `sha256:${createHash('sha256').update(body).digest('hex')}`;

  fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
  fs.writeFileSync(OUT_PATH, JSON.stringify(receipt, null, 2) + '\n', 'utf8');
  console.log(JSON.stringify(receipt, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
